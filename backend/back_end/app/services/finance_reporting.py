"""Institution-wide money movement, without mixing currencies or duplicating payroll."""
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal

from django.db.models import CharField, Count, Sum, Value
from django.db.models.functions import Coalesce, NullIf, Trim, Upper
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from ..models import Expenses, Payment, StationeryPurchase, TuitionPaymentAdjustment
from ..shamsi import format_calendar_date, get_module_calendar, parse_calendar_date
from .billing_service import billing_period_for_date, period_start_date

ZERO = Decimal('0.00')
UNKNOWN = 'UNASSIGNED'
FINANCE_PERMISSIONS = ('reports.view', 'fees.view', 'expenses.view', 'stationery.view')


def currency_expression(*fields):
    return Coalesce(*(NullIf(Upper(Trim(field)), Value('')) for field in fields),
                    Value(UNKNOWN), output_field=CharField())


def report_period(tenant, params):
    today = timezone.localdate()
    preset = params.get('period', 'this_month')
    calendar = get_module_calendar(tenant, 'reports')
    month, year, _ = billing_period_for_date(tenant, today, 'reports')
    start, end = None, today
    if preset == 'today':
        start = today
    elif preset == 'this_month':
        start = period_start_date(month, year, calendar)
    elif preset == 'last_month':
        end = period_start_date(month, year, calendar) - timedelta(days=1)
        month, year, _ = billing_period_for_date(tenant, end, 'reports')
        start = period_start_date(month, year, calendar)
    elif preset == 'this_year':
        start = period_start_date(1, year, calendar)
    elif preset == 'custom':
        try:
            start = parse_calendar_date(params.get('start_date'), calendar)
            end = parse_calendar_date(params.get('end_date'), calendar)
        except (ValueError, TypeError, OverflowError):
            raise ValidationError({'dates': 'Enter valid start and end dates.'})
        if not start or not end:
            raise ValidationError({'dates': 'Choose both a start date and an end date.'})
        if start < date(1900, 1, 1):
            raise ValidationError({'dates': 'Start date must be in 1900 or later.'})
        if start > end:
            raise ValidationError({'dates': 'Start date must be on or before end date.'})
        if end > today:
            raise ValidationError({'dates': 'End date cannot be in the future.'})
    elif preset != 'all_time':
        raise ValidationError({'period': 'Choose a valid reporting period.'})
    return preset, start, end, calendar


def source_queries(tenant):
    return [
        ('fees', Payment.objects.filter(tenant=tenant).annotate(
            report_currency=currency_expression('currency', 'tuition_allocation__currency')),
         'payment_date', 'amount_paid', None),
        ('refunds', TuitionPaymentAdjustment.objects.filter(tenant=tenant).annotate(
            report_currency=currency_expression('allocation__currency')),
         'adjustment_date', 'amount', None),
        # Linked salary payments and advances are already Expenses. Never add them again.
        # Archiving is organizational; it does not reverse a recorded disbursement.
        ('expenses', Expenses.objects.filter(tenant=tenant).annotate(
            report_currency=currency_expression('currency'),
            cash_date=Coalesce('payment_date', 'expense_date')),
         'cash_date', 'amount', 'category__name'),
        # Only fully paid sales establish an exact collection amount.
        # Older sales with no currency snapshot remain explicitly unassigned.
        ('sales', StationeryPurchase.objects.filter(tenant=tenant, payment_status='paid').annotate(
            report_currency=currency_expression('currency')),
         'date', 'total', None),
    ]


def empty_bucket():
    return {'fees': ZERO, 'sales': ZERO, 'refunds': ZERO, 'expenses': ZERO,
            'count': 0, 'categories': defaultdict(lambda: ZERO),
            'days': defaultdict(lambda: {'income': ZERO, 'spending': ZERO})}


def aggregate_sources(tenant, start, end):
    buckets = defaultdict(empty_bucket)
    for source, queryset, date_field, amount_field, category_field in source_queries(tenant):
        queryset = queryset.filter(**{f'{date_field}__lte': end})
        if start:
            queryset = queryset.filter(**{f'{date_field}__gte': start})
        fields = ['report_currency', date_field]
        if category_field:
            fields.append(category_field)
        groups = queryset.order_by().values(*fields).annotate(total=Sum(amount_field), entries=Count('pk'))
        for row in groups:
            code = row['report_currency']
            if code != UNKNOWN and (len(code) != 3 or not code.isascii() or not code.isalpha()):
                code = UNKNOWN
            bucket = buckets[code]
            total = row['total'] or ZERO
            bucket[source] += total
            bucket['count'] += row['entries']
            day = bucket['days'][row[date_field]]
            if source == 'expenses':
                day['spending'] += total
                bucket['categories'][row[category_field] or 'Uncategorized'] += total
            else:
                day['income'] += -total if source == 'refunds' else total
    return buckets


def totals(bucket):
    income = bucket['fees'] + bucket['sales'] - bucket['refunds']
    spending = bucket['expenses']
    return {'income': income, 'spending': spending, 'net': income - spending,
            'fee_collections': bucket['fees'], 'stationery_collections': bucket['sales'],
            'refunds': bucket['refunds'], 'transaction_count': bucket['count']}


def trend_rows(tenant, bucket, start, end, calendar):
    start = start or min(bucket['days'], default=end)
    daily = (end - start).days <= 61
    groups = defaultdict(lambda: {'income': ZERO, 'spending': ZERO})
    cursor = start
    # Include quiet periods so a chart never hides days with no transactions.
    while cursor <= end:
        if daily:
            key = cursor
            next_day = cursor + timedelta(days=1)
        else:
            month, year, _ = billing_period_for_date(tenant, cursor, 'reports')
            key = period_start_date(month, year, calendar)
            next_month = 1 if month == 12 else month + 1
            next_day = period_start_date(next_month, year + (month == 12), calendar)
        groups[key]
        cursor = next_day
    for day, values in bucket['days'].items():
        if daily:
            key = day
        else:
            month, year, _ = billing_period_for_date(tenant, day, 'reports')
            key = period_start_date(month, year, calendar)
        for field in ('income', 'spending'):
            groups[key][field] += values[field]
    return ('daily' if daily else 'monthly'), [
        {'date': day.isoformat(), 'label': format_calendar_date(day, calendar),
         **values, 'net': values['income'] - values['spending']}
        for day, values in sorted(groups.items())
    ]


def finance_report(tenant, params):
    preset, start, end, calendar = report_period(tenant, params)
    buckets = aggregate_sources(tenant, start, end)
    available = sorted((code for code in buckets if code != UNKNOWN), key=lambda code: (code != 'AFN', code))
    if not available:
        available = ['AFN']
    currency = params.get('currency') or available[0]
    currency = currency.upper()
    if currency not in available:
        # A selected currency may have no activity in the new date range.
        if len(currency) != 3 or not currency.isascii() or not currency.isalpha():
            raise ValidationError({'currency': 'Choose a valid currency.'})
        available.append(currency)
    bucket = buckets.get(currency, empty_bucket())
    previous = None
    comparison_period = None
    if start:
        previous_end = start - timedelta(days=1)
        previous_start = previous_end - (end - start)
        previous = totals(aggregate_sources(tenant, previous_start, previous_end).get(currency, empty_bucket()))
        comparison_period = {'start_date': previous_start.isoformat(), 'end_date': previous_end.isoformat()}
    partial_sales = StationeryPurchase.objects.filter(tenant=tenant, payment_status='partial', date__lte=end)
    if start:
        partial_sales = partial_sales.filter(date__gte=start)
    granularity, trend = trend_rows(tenant, bucket, start, end, calendar)
    unknown = buckets.get(UNKNOWN, empty_bucket())
    return {
        'currency': currency, 'currencies': available, 'calendar_type': calendar,
        'period': {'preset': preset, 'start_date': start.isoformat() if start else None, 'end_date': end.isoformat()},
        'comparison_period': comparison_period, 'previous': previous,
        'summary': totals(bucket), 'granularity': granularity, 'trend': trend,
        'expense_categories': [{'name': name, 'amount': amount} for name, amount in
                               sorted(bucket['categories'].items(), key=lambda item: (-item[1], item[0]))],
        'coverage': {'unassigned_transactions': unknown['count'], 'partial_sales': partial_sales.count()},
        'generated_at': timezone.now(),
    }
