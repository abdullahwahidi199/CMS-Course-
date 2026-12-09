from datetime import date
from decimal import Decimal
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase
from rest_framework.test import APIClient

from .models import (Classes, Course, Enrollment, ExpenseCategory, Expenses, Invoice, Payment,
                     PayrollRecord, Role, SalaryAdvance, SalaryPayment, SalaryProfile, Staff,
                     StationeryItem, StationeryPurchase, StudentLedgerEntry, Students, Tenant,
                     TuitionPaymentAdjustment, TuitionPaymentAllocation, User)
from .rbac import seed_permissions_and_roles
from .services.finance_reporting import finance_report
from .shamsi import to_gregorian

D = Decimal


class FinanceReportTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.tenant = Tenant.objects.create(name='Finance institution', notification_settings={
            'calendar_settings': {'default_calendar': 'gregorian'}})
        seed_permissions_and_roles(cls.tenant)
        cls.actor = User.objects.create(username='finance-admin', tenant=cls.tenant,
                                        role=Role.objects.get(tenant=cls.tenant, slug='admin'))
        cls.student = Students.objects.create(tenant=cls.tenant, name='Finance student', f_name='Guardian',
            parent_mobile_number='0700', address='Kabul',
            user=User.objects.create(username='finance-student', tenant=cls.tenant))
        cls.course = Course.objects.create(tenant=cls.tenant, name='Finance course', code='FIN')
        cls.batch = Classes.objects.create(tenant=cls.tenant, course=cls.course, name='Finance batch',
            subjects='English', startDate=date(2026, 1, 1), endDate=date(2026, 12, 31))
        cls.enrollment = Enrollment.objects.create(tenant=cls.tenant, student=cls.student,
                                                   course=cls.course, batch=cls.batch)
        cls.invoice = Invoice.objects.create(tenant=cls.tenant, student=cls.student, enrollment=cls.enrollment,
            course=cls.course, batch=cls.batch, invoice_number='FIN-INV', month=1, year=2026,
            amount=2000, monthly_fee=2000, final_amount=2000, balance=2000, due_date=date(2026, 1, 1))
        cls.rent = ExpenseCategory.objects.create(tenant=cls.tenant, name='Rent')

    def setUp(self):
        self.clock = patch('django.utils.timezone.localdate', return_value=date(2026, 2, 15))
        self.clock.start()
        self.addCleanup(self.clock.stop)
        self.client = APIClient()
        self.client.force_authenticate(self.actor)

    def payment(self, amount='1000', day=date(2026, 1, 10), currency='AFN', tenant=None):
        return Payment.objects.create(tenant=tenant or self.tenant, invoice=self.invoice,
            student=self.student, enrollment=self.enrollment, received_by=self.actor,
            receipt_number=str(uuid4()), payment_method='cash', amount_paid=amount,
            currency=currency, payment_date=day)

    def expense(self, amount='200', day=date(2026, 1, 10), **kwargs):
        kwargs.setdefault('category', self.rent)
        return Expenses.objects.create(tenant=self.tenant, name='Recorded expense', amount=amount,
            expense_date=day, date=day, **kwargs)

    def report(self, **params):
        return finance_report(self.tenant, {'period': 'custom', 'start_date': '2026-01-01',
                              'end_date': '2026-01-31', **params})

    def allocation(self, payment):
        return TuitionPaymentAllocation.objects.create(tenant=self.tenant, created_by=self.actor, payment=payment,
            enrollment=self.enrollment, batch=self.batch, collection_date=payment.payment_date,
            tuition_amount=payment.amount_paid, other_amount=0, currency='AFN', reason='Reviewed')

    def refund(self, payment, amount, day):
        allocation = self.allocation(payment)
        ledger = StudentLedgerEntry.objects.create(tenant=self.tenant, student=self.student,
            invoice=self.invoice, payment=payment, description='Refund', debit=amount,
            transaction_date=day, transaction_type='refund')
        return TuitionPaymentAdjustment.objects.create(tenant=self.tenant, created_by=self.actor, allocation=allocation,
            kind='refund', amount=amount, tuition_amount=amount, adjustment_date=day,
            reason='Refunded fee', ledger_entry=ledger)

    def test_income_spending_and_net_reconcile_with_trend_and_categories(self):
        self.payment('1000.35', date(2026, 1, 1))
        self.payment('200.15', date(2026, 1, 31))
        self.payment('900', date(2026, 2, 1))
        self.expense('200.10')
        self.expense('50.05', category=None)
        data = self.report()
        self.assertEqual(data['summary']['income'], D('1200.50'))
        self.assertEqual(data['summary']['spending'], D('250.15'))
        self.assertEqual(data['summary']['net'], D('950.35'))
        self.assertEqual(len(data['trend']), 31)
        self.assertEqual(sum(row['net'] for row in data['trend']), D('950.35'))
        self.assertEqual(sum(row['amount'] for row in data['expense_categories']), D('250.15'))

    def test_refunds_use_their_own_date_even_when_original_receipt_is_earlier(self):
        payment = self.payment('1000', date(2025, 12, 20))
        self.refund(payment, '150', date(2026, 1, 20))
        data = self.report()
        self.assertEqual(data['summary']['income'], D('-150'))
        self.assertEqual(data['summary']['refunds'], D('150'))
        self.assertEqual(data['summary']['net'], D('-150'))
        self.assertEqual(data['previous']['income'], D('1000'))

    def test_salary_payments_and_advances_are_counted_once(self):
        staff = Staff.objects.create(tenant=self.tenant, name='Staff member', role='Office', phone_number='0700')
        profile = SalaryProfile.objects.create(tenant=self.tenant, created_by=self.actor, staff=staff)
        payroll = PayrollRecord.objects.create(tenant=self.tenant, created_by=self.actor, profile=profile, month=1, year=2026,
            period_calendar='gregorian', period_start=date(2026, 1, 1), period_end=date(2026, 1, 31),
            base_amount=300, gross_amount=300, net_payable=300, input_fingerprint='verified', status='paid')
        salary_expense = self.expense('300', subcategory='salary_payment')
        SalaryPayment.objects.create(tenant=self.tenant, created_by=self.actor, payroll=payroll, amount=300,
            payment_date=date(2026, 1, 10), payment_method='cash', expense=salary_expense)
        advance_expense = self.expense('50', subcategory='salary_advance')
        SalaryAdvance.objects.create(tenant=self.tenant, created_by=self.actor, profile=profile, amount=50,
            advance_date=date(2026, 1, 10), payment_method='cash', expense=advance_expense)
        self.assertEqual(self.report()['summary']['spending'], D('350'))

    def test_archived_expenses_remain_in_financial_history_and_payment_date_wins(self):
        self.expense('80', day=date(2025, 12, 1), payment_date=date(2026, 1, 12), is_archived=True)
        self.expense('20', payment_date=date(2026, 2, 1))
        self.assertEqual(self.report()['summary']['spending'], D('80'))

    def test_currencies_and_unknown_receipts_are_never_combined(self):
        self.payment('1000', currency=' afn ')
        self.payment('20', currency='USD')
        self.payment('9999', currency='')
        reviewed = self.payment('100', currency='')
        self.allocation(reviewed)
        self.expense('200', currency='AFN')
        self.expense('5', currency='USD')
        data = self.report()
        self.assertEqual(data['currencies'], ['AFN', 'USD'])
        self.assertEqual(data['summary']['income'], D('1100'))
        self.assertEqual(data['coverage']['unassigned_transactions'], 1)
        self.assertEqual(self.report(currency='USD')['summary']['net'], D('15'))
        response = self.client.get('/api/v1/finance-report/', {'currency': 'UNASSIGNED'})
        self.assertEqual(response.status_code, 400)

    def test_stationery_only_complete_sales_are_eligible_and_unknown_currency_is_flagged(self):
        for status in ['paid', 'partial', 'pending', 'cancelled']:
            StationeryPurchase.objects.create(tenant=self.tenant, receipt_number=f'FIN-{status}',
                date=date(2026, 1, 1), total=100, payment_status=status)
        data = self.report()
        self.assertEqual(data['coverage'], {'partial_sales': 1, 'unassigned_transactions': 1})
        self.assertEqual(data['summary']['income'], D('0'))

    def test_previous_period_is_equal_length_and_all_time_has_no_comparison(self):
        self.payment('125', date(2025, 12, 20))
        data = self.report()
        self.assertEqual(data['comparison_period'], {'start_date': '2025-12-01', 'end_date': '2025-12-31'})
        self.assertEqual(data['previous']['income'], D('125'))
        self.assertIsNone(self.report(period='all_time')['previous'])

    def test_shamsi_presets_use_report_calendar_boundaries(self):
        self.tenant.notification_settings = {'calendar_settings': {'default_calendar': 'shamsi'}}
        self.tenant.save(update_fields=['notification_settings'])
        with patch('django.utils.timezone.localdate', return_value=to_gregorian(1405, 1, 10)):
            data = finance_report(self.tenant, {'period': 'this_month'})
            self.assertEqual(data['period']['start_date'], to_gregorian(1405, 1, 1).isoformat())
            self.assertEqual(data['trend'][0]['label'], '1405-01-01')
            previous = finance_report(self.tenant, {'period': 'last_month'})
            self.assertEqual(previous['period']['start_date'], to_gregorian(1404, 12, 1).isoformat())
            custom = finance_report(self.tenant, {'period': 'custom', 'start_date': '1405-01-01', 'end_date': '1405-01-10'})
            self.assertEqual(custom['period'], data['period'] | {'preset': 'custom'})

    def test_invalid_or_reversed_dates_return_400(self):
        for params in [
            {'period': 'custom'},
            {'period': 'custom', 'start_date': 'bad', 'end_date': '2026-01-31'},
            {'period': 'custom', 'start_date': '2026-02-01', 'end_date': '2026-01-31'},
            {'period': 'custom', 'start_date': '2026-01-01', 'end_date': '2027-01-01'},
            {'period': 'unknown'}, {'currency': 'AFN,USD'},
            {'period': 'custom', 'start_date': '0001-01-01', 'end_date': '2026-01-01'},
        ]:
            with self.subTest(params=params):
                response = self.client.get('/api/v1/finance-report/', params)
                self.assertEqual(response.status_code, 400, response.data)

    def test_permissions_and_tenant_isolation_including_super_admin(self):
        self.payment('100')
        other = Tenant.objects.create(name='Other institution')
        self.payment('9999', tenant=other)
        self.assertEqual(self.report()['summary']['income'], D('100'))
        teacher = User.objects.create(username='finance-teacher', tenant=self.tenant,
                                      role=Role.objects.get(tenant=self.tenant, slug='teacher'))
        self.client.force_authenticate(teacher)
        self.assertEqual(self.client.get('/api/v1/finance-report/').status_code, 403)
        self.actor.role = Role.objects.get(tenant=self.tenant, slug='super-admin')
        self.actor.save(update_fields=['role'])
        self.client.force_authenticate(self.actor)
        data = self.client.get('/api/v1/finance-report/', {'period': 'all_time'}).data
        self.assertEqual(data['summary']['income'], D('100'))
        self.actor.tenant = None
        self.actor.save(update_fields=['tenant'])
        self.assertEqual(self.client.get('/api/v1/finance-report/').status_code, 403)

    def test_api_csv_uses_same_filtered_totals_and_neutralizes_spreadsheet_formulas(self):
        self.payment('400')
        self.rent.name = '=SUM(1,2)'
        self.rent.save(update_fields=['name'])
        self.expense('100')
        response = self.client.get('/api/v1/finance-report/', {'period': 'custom',
            'start_date': '2026-01-01', 'end_date': '2026-01-31', 'export': 'csv'})
        self.assertEqual(response.status_code, 200)
        csv = response.content.decode()
        self.assertIn('Summary,Period result,400.00,100.00,300.00,AFN', csv)
        self.assertIn("'=SUM", csv)

    def test_export_requires_export_permission(self):
        role = Role.objects.create(tenant=self.tenant, name='Finance viewer', slug='finance-viewer')
        role.permissions.set(self.actor.role.permissions.filter(code__in=[
            'reports.view', 'fees.view', 'expenses.view', 'stationery.view']))
        self.actor.role = role
        self.actor.save(update_fields=['role'])
        self.assertEqual(self.client.get('/api/v1/finance-report/').status_code, 200)
        self.assertEqual(self.client.get('/api/v1/finance-report/', {'export': 'csv'}).status_code, 403)

    def test_new_stationery_sale_snapshots_currency_and_enters_finance_report(self):
        item = StationeryItem.objects.create(tenant=self.tenant, item_name='Notebook', sku='FIN-NOTE',
            category='notebooks', cost_price=30, selling_price=50, quantity=10)
        response = self.client.post('/api/v1/stationery-purchases/', {
            'currency': 'afn', 'payment_status': 'paid', 'discount': 0, 'tax': 0,
            'items': [{'item': item.pk, 'quantity': 2, 'price': '50.00'}],
        }, format='json')
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data['currency'], 'AFN')
        data = finance_report(self.tenant, {'period': 'this_month'})
        self.assertEqual(data['summary']['stationery_collections'], D('100'))
        self.assertEqual(data['summary']['income'], D('100'))
        self.assertEqual(data['coverage']['unassigned_transactions'], 0)
