"""Reports read stored payroll snapshots; reporting never regenerates earnings."""
import csv
from decimal import Decimal, InvalidOperation

from django.db.models import Sum
from django.http import HttpResponse

from ..models import PayrollAdjustment, PayrollRecord, SalaryAdvance, SalaryPayment
from .payroll_common import ZERO, authorize, canonical, period
from .payroll_service import advance_balances


def _selection(queryset, params, profile_path="profile", snapshot=False):
    if params.get("profile"):
        queryset = queryset.filter(**{f"{profile_path}_id": int(params["profile"])})
    if params.get("category") in ("teacher", "staff"):
        if snapshot:
            queryset = queryset.filter(employee_snapshot__category=params["category"])
        else:
            queryset = queryset.filter(**{f"{profile_path}__teacher__isnull": params["category"] == "staff"})
    if params.get("currency"):
        queryset = queryset.filter(currency=params["currency"].upper())
    return queryset


def payroll_report(*, actor, params, permission="reports"):
    authorize(actor, actor.tenant_id, permission)
    rows = _selection(PayrollRecord.objects.filter(tenant_id=actor.tenant_id).exclude(status="cancelled"), params, snapshot=True)
    history = rows
    payments = SalaryPayment.objects.filter(tenant_id=actor.tenant_id).select_related("payroll")
    if params.get("profile"):
        payments = payments.filter(payroll__profile_id=int(params["profile"]))
    if params.get("category") in ("teacher", "staff"):
        payments = payments.filter(payroll__employee_snapshot__category=params["category"])
    if params.get("currency"):
        payments = payments.filter(payroll__currency=params["currency"].upper())
    advances = _selection(SalaryAdvance.objects.filter(tenant_id=actor.tenant_id).select_related("profile__teacher", "profile__staff"), params)
    adjustments = _selection(PayrollAdjustment.objects.filter(tenant_id=actor.tenant_id).select_related("profile__teacher", "profile__staff"), params)
    if params.get("month") and params.get("year"):
        _, _, calendar, start, end = period(params["month"], params["year"], params.get("period_calendar", "gregorian"))
        rows = rows.filter(period_start=start, period_end=end, period_calendar=calendar)
        history = history.filter(period_end__lte=end, period_calendar=calendar)
        payments = payments.filter(payment_date__range=(start, end))
        adjustments = adjustments.filter(adjustment_date__range=(start, end))
    rows = list(rows.select_related("profile").prefetch_related("payments").order_by("period_start", "id"))
    summary, category_totals = {}, {}
    payroll_rows, class_rows = [], []
    for row in rows:
        paid = sum((item.amount for item in row.payments.all()), ZERO)
        outstanding = max(row.net_payable - paid, ZERO)
        debit = max(paid - row.net_payable, ZERO)
        totals = summary.setdefault(row.currency, {
            "currency": row.currency, "employees": set(), "records": 0, "pending": 0,
            "gross": ZERO, "net": ZERO, "paid": ZERO, "outstanding": ZERO, "employee_debits": ZERO,
            "fixed": ZERO, "percentage": ZERO, "bonuses": ZERO, "deductions": ZERO, "recoveries": ZERO, "corrections": ZERO,
        })
        totals["employees"].add(row.profile_id)
        totals["records"] += 1
        totals["pending"] += int(row.status in ("draft", "pending_review"))
        for key, value in (
            ("gross", row.gross_amount), ("net", row.net_payable), ("paid", paid),
            ("outstanding", outstanding), ("employee_debits", debit), ("fixed", row.base_amount),
            ("percentage", row.percentage_amount), ("bonuses", row.bonus_amount),
            ("deductions", row.deduction_amount), ("recoveries", row.recovery_amount), ("corrections", row.correction_amount),
        ):
            totals[key] += value
        category = row.employee_snapshot["category"]
        category_key = (row.currency, category)
        category_totals[category_key] = category_totals.get(category_key, ZERO) + row.gross_amount
        payroll_rows.append({
            "id": row.pk, "profile": row.profile_id, "employee": row.employee_snapshot["name"],
            "category": category, "period_start": row.period_start, "period_end": row.period_end,
            "period_calendar": row.period_calendar, "month": row.month, "year": row.year, "currency": row.currency,
            "base": row.base_amount, "percentage": row.percentage_amount, "gross": row.gross_amount,
            "bonuses": row.bonus_amount, "deductions": row.deduction_amount, "advance_recovery": row.recovery_amount,
            "corrections": row.correction_amount, "net": row.net_payable, "paid": paid,
            "outstanding": outstanding, "employee_debit": debit, "status": row.status,
        })
        for item in row.calculation_snapshot.get("class_breakdown", []):
            class_rows.append({"payroll_id": row.pk, "employee": row.employee_snapshot["name"],
                               "period_start": row.period_start, "currency": row.currency, **item})
    for group in summary.values():
        group["employees"] = len(group["employees"])
    trend = list(history.values("period_start", "period_calendar", "month", "year", "currency").annotate(
        gross=Sum("gross_amount"), net=Sum("net_payable"),
    ).order_by("-period_start")[:24])
    payment_rows = [{
        "id": item.pk, "payroll_id": item.payroll_id, "employee": item.payroll.employee_snapshot["name"],
        "payment_date": item.payment_date, "amount": item.amount, "currency": item.payroll.currency,
        "method": item.payment_method, "reference": item.reference_number, "expense_id": item.expense_id,
    } for item in payments.order_by("-payment_date", "-id")]
    advance_rows = [{
        "id": item.pk, "profile": item.profile_id, "employee": item.profile.employee_name, "currency": item.currency,
        "advance_date": item.advance_date, "amount": item.amount, **advance_balances(item),
    } for item in advances.order_by("-advance_date", "-id")]
    adjustment_rows = [{
        "id": item.pk, "profile": item.profile_id, "employee": item.profile.employee_name, "currency": item.currency,
        "kind": item.kind, "amount": item.amount, "date": item.adjustment_date, "reason": item.reason,
        "status": item.status, "payroll_id": item.payroll_id, "advance_id": item.advance_id,
        "source_payroll_id": item.source_payroll_id,
    } for item in adjustments.order_by("-adjustment_date", "-id")]
    return canonical({
        "policy": "collection_v1", "summary": list(summary.values()), "payroll": payroll_rows,
        "fixed_salaries": [row for row in payroll_rows if row["base"] != ZERO],
        "percentage_salaries": [row for row in payroll_rows if row["percentage"] != ZERO],
        "outstanding": [row for row in payroll_rows if row["outstanding"] > ZERO],
        "class_earnings": class_rows, "payments": payment_rows, "advances": advance_rows,
        "adjustments": adjustment_rows, "trend": list(reversed(trend)),
        "categories": [{"currency": currency, "category": category, "gross": gross} for (currency, category), gross in category_totals.items()],
        "advance_balance_basis": "Current outstanding and reserved balances; cash payment history uses actual disbursement dates.",
    })


def csv_report(*, actor, rows, dataset):
    authorize(actor, actor.tenant_id, "export")
    response = HttpResponse(content_type="text/csv; charset=utf-8")
    response["Content-Disposition"] = f'attachment; filename="payroll-{dataset}.csv"'
    response.write("\ufeff")
    writer = csv.writer(response)
    if rows:
        writer.writerow(rows[0].keys())
    for row in rows:
        values = []
        for value in row.values():
            text = str(value if value is not None else "")
            if text.startswith(("=", "+", "-", "@", "\t", "\r")):
                try:
                    if not Decimal(text).is_finite():
                        raise InvalidOperation
                except InvalidOperation:
                    text = "'" + text
            values.append(text)
        writer.writerow(values)
    return response
