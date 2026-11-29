from datetime import date
from decimal import Decimal
from unittest.mock import patch
from uuid import uuid4

from django.db import IntegrityError, transaction
from rest_framework.test import APIClient

from django.test import TestCase, TransactionTestCase

from .enterprise_services import generate_monthly_invoices
from .models import Payment, RBACPermission, Classes, Course, Enrollment, FeePlan, Invoice, Role, StudentLedgerEntry, Students, Tenant, User
from .services.billing_service import apply_invoice_discount, cancel_invoice, record_payment, waive_invoice_balance
from .services.enrollment_service import create_enrollment, transition_enrollment
from .services.promotion_service import promote_student
from .shamsi import CALENDAR_SHAMSI, to_shamsi


class BillingRegressionTests(TestCase):
    today = date(2026, 8, 5)

    @classmethod
    def setUpTestData(cls):
        cls.tenant = Tenant.objects.create(name="Billing regression school")
        cls.role = Role.objects.create(tenant=cls.tenant, name="Admin", slug="admin")
        cls.admin = User.objects.create(username="billing-admin", tenant=cls.tenant, role=cls.role)
        for action in ("view", "create", "update", "manage", "collect_payment"):
            permission, _ = RBACPermission.objects.get_or_create(code=f"fees.{action}", defaults={"module": "fees", "action": action, "label": action})
            cls.role.permissions.add(permission)
        cls.course = Course.objects.create(tenant=cls.tenant, name="English", code="BILL-ENG")
        cls.batch = Classes.objects.create(tenant=cls.tenant, course=cls.course, name="Starter", subjects="English", startDate=date(2026, 1, 1), endDate=date(2026, 12, 31))
        cls.student_user = User.objects.create(username="billing-student", tenant=cls.tenant)
        cls.student = Students.objects.create(tenant=cls.tenant, user=cls.student_user, name="Billing student", f_name="Guardian", role_number="BILL-1", parent_mobile_number="555", address="Test address")
        cls.enrollment = Enrollment.objects.create(tenant=cls.tenant, student=cls.student, course=cls.course, batch=cls.batch, enrollment_date=date(2026, 1, 1))
        cls.plan = FeePlan.objects.create(tenant=cls.tenant, course=cls.course, monthly_fee=Decimal("400"), currency="AFN", created_by=cls.admin)

    def setUp(self):
        clock = patch("django.utils.timezone.localdate", return_value=self.today)
        clock.start()
        self.addCleanup(clock.stop)
        self.client = APIClient()
        self.client.force_authenticate(user=self.admin)

    def generate(self, month=8, year=2026, **kwargs):
        return generate_monthly_invoices(tenant=self.tenant, month=month, year=year, user=self.admin, enrollment=kwargs.pop("enrollment", self.enrollment), **kwargs)

    def test_admission_and_shamsi_generation_only_create_one_invoice(self):
        # A fresh admission cannot duplicate an open enrollment in the same batch.
        transition_enrollment(self.enrollment, status="completed", completed_date=self.today)
        with patch("django.utils.timezone.localdate", return_value=self.today):
            enrollment = create_enrollment(tenant=self.tenant, student=self.student, batch=self.batch, enrollment_date=self.today, created_by=self.admin)
            year, month, _ = to_shamsi(self.today)
            generated = self.generate(month, year, enrollment=enrollment, period_calendar=CALENDAR_SHAMSI)
        self.assertEqual(generated, [])
        self.assertEqual(Invoice.objects.filter(enrollment=enrollment).count(), 1)
        invoice = Invoice.objects.get(enrollment=enrollment)
        self.assertEqual((invoice.billing_year, invoice.billing_month), (year, month))

    def test_promotion_and_shamsi_generation_only_create_one_invoice(self):
        next_batch = Classes.objects.create(tenant=self.tenant, course=self.course, name="Next level", subjects="English", startDate=date(2026, 1, 1), endDate=date(2026, 12, 31))
        with patch("django.utils.timezone.localdate", return_value=self.today):
            enrollment, _ = promote_student(self.student, next_batch, user=self.admin, promotion_date=self.today)
            year, month, _ = to_shamsi(self.today)
            generated = self.generate(month, year, enrollment=enrollment, period_calendar=CALENDAR_SHAMSI)
        self.assertEqual(generated, [])
        self.assertEqual(Invoice.objects.filter(enrollment=enrollment).count(), 1)

    def test_latest_one_time_plan_is_checked_before_generating_second_period(self):
        with patch("django.utils.timezone.localdate", return_value=self.today):
            self.generate(7, 2026)
            self.plan.billing_cycle = FeePlan.BillingCycle.BATCH
            self.plan.save(update_fields=["billing_cycle"])
            generated = self.generate(8, 2026)
        self.assertEqual(generated, [])
        self.assertEqual(Invoice.objects.filter(enrollment=self.enrollment).count(), 1)

    def test_regeneration_does_not_reopen_a_fully_waived_invoice(self):
        with patch("django.utils.timezone.localdate", return_value=self.today):
            invoice = self.generate()[0]
            waive_invoice_balance(invoice=invoice, user=self.admin, notes="Approved waiver")
            generated = self.generate()
        invoice.refresh_from_db()
        self.assertEqual(generated, [])
        self.assertEqual(invoice.status, Invoice.Status.PAID)
        self.assertEqual(invoice.balance, Decimal("0.00"))
        self.assertEqual(sum(entry.debit - entry.credit for entry in StudentLedgerEntry.objects.filter(invoice=invoice)), Decimal("0.00"))

    def test_explicit_future_due_date_prevents_premature_late_fee(self):
        self.plan.due_day = 1
        self.plan.late_fee_amount = Decimal("50")
        self.plan.save(update_fields=["due_day", "late_fee_amount"])
        with patch("django.utils.timezone.localdate", return_value=self.today):
            invoice = self.generate(due_date=date(2026, 8, 20))[0]
        self.assertEqual(invoice.late_fee, Decimal("0.00"))
        self.assertEqual(invoice.final_amount, Decimal("400.00"))

    def test_regeneration_preserves_approved_manual_discount(self):
        with patch("django.utils.timezone.localdate", return_value=self.today):
            invoice = self.generate()[0]
            apply_invoice_discount(invoice=invoice, amount=100, user=self.admin, notes="Approved discount")
            self.generate()
        invoice.refresh_from_db()
        self.assertEqual(invoice.discount, Decimal("100.00"))
        self.assertEqual(invoice.balance, Decimal("300.00"))
        self.assertEqual(sum(entry.debit - entry.credit for entry in StudentLedgerEntry.objects.filter(invoice=invoice)), Decimal("300.00"))


    def test_repeated_generation_has_one_invoice_and_one_ledger_debit(self):
        invoice = self.generate()[0]
        self.assertEqual(self.generate(), [])
        self.assertEqual(self.generate(), [])
        self.assertEqual(Invoice.objects.filter(enrollment=self.enrollment).count(), 1)
        self.assertEqual(StudentLedgerEntry.objects.filter(invoice=invoice).count(), 1)
        self.assertEqual(invoice.period_calendar, "gregorian")
        self.assertEqual(invoice.period_start, date(2026, 8, 1))
        self.assertEqual(invoice.period_end, date(2026, 8, 31))

    def test_switching_calendars_cannot_create_overlapping_charges(self):
        invoice = self.generate()[0]
        with self.assertRaisesMessage(ValueError, "already covers part"):
            self.generate(5, 1405, period_calendar=CALENDAR_SHAMSI)
        self.assertEqual(Invoice.objects.filter(enrollment=self.enrollment).count(), 1)
        invoice.refresh_from_db()
        self.assertEqual(invoice.balance, Decimal("400.00"))

    def test_period_start_has_database_uniqueness_protection(self):
        invoice = self.generate()[0]
        with self.assertRaises(IntegrityError), transaction.atomic():
            Invoice.objects.create(tenant=self.tenant, enrollment=self.enrollment, student=self.student, course=self.course, batch=self.batch,
                invoice_number="DUPLICATE-PERIOD", month=9, year=2026, billing_month=9, billing_year=2026,
                period_start=invoice.period_start, period_end=invoice.period_end, due_date=date(2026, 9, 5), amount=400, final_amount=400)

    def test_paid_or_partially_paid_invoice_is_not_repriced(self):
        invoice = self.generate()[0]
        record_payment(invoice=invoice, amount_paid=100, payment_method="cash", received_by=self.admin)
        self.plan.monthly_fee = 500
        self.plan.save(update_fields=["monthly_fee"])
        self.assertEqual(self.generate(), [])
        invoice.refresh_from_db()
        self.assertEqual(invoice.final_amount, Decimal("400.00"))
        self.assertEqual(invoice.balance, Decimal("300.00"))

    def test_shamsi_future_invoice_is_cancelled_with_a_ledger_credit_on_closure(self):
        invoice = self.generate(6, 1405, period_calendar=CALENDAR_SHAMSI)[0]
        transition_enrollment(self.enrollment, status=Enrollment.Status.COMPLETED, user=self.admin, completed_date=self.today)
        invoice.refresh_from_db()
        self.assertEqual(invoice.status, Invoice.Status.CANCELLED)
        self.assertEqual(invoice.balance, Decimal("0.00"))
        self.assertEqual(sum(row.debit - row.credit for row in StudentLedgerEntry.objects.filter(invoice=invoice)), Decimal("0.00"))

    def test_reference_sequence_does_not_reuse_a_gap(self):
        invoice = self.generate()[0]
        prefix = invoice.invoice_number.rsplit("-", 1)[0]
        Invoice.objects.filter(pk=invoice.pk).update(invoice_number=f"{prefix}-00002")
        next_invoice = self.generate(9, 2026)[0]
        self.assertEqual(next_invoice.invoice_number, f"{prefix}-00003")

    def test_full_payment_retry_returns_original_payment_without_new_ledger_entry(self):
        invoice = self.generate()[0]
        key = uuid4()
        first = record_payment(invoice=invoice, amount_paid=400, payment_method="cash", received_by=self.admin, idempotency_key=key)
        second = record_payment(invoice=invoice, amount_paid=400, payment_method="cash", received_by=self.admin, idempotency_key=key)
        invoice.refresh_from_db()
        self.assertEqual(first.pk, second.pk)
        self.assertEqual(invoice.paid_amount, Decimal("400.00"))
        self.assertEqual(Payment.objects.filter(invoice=invoice).count(), 1)
        self.assertEqual(StudentLedgerEntry.objects.filter(payment=first).count(), 1)

    def test_payment_request_identifier_cannot_be_reused_for_different_amount(self):
        invoice = self.generate()[0]
        key = uuid4()
        record_payment(invoice=invoice, amount_paid=100, payment_method="cash", received_by=self.admin, idempotency_key=key)
        with self.assertRaisesMessage(ValueError, "different payment details"):
            record_payment(invoice=invoice, amount_paid=200, payment_method="cash", received_by=self.admin, idempotency_key=key)
        invoice.refresh_from_db()
        self.assertEqual(invoice.paid_amount, Decimal("100.00"))

    def test_payment_api_retries_after_full_payment_are_idempotent(self):
        invoice = self.generate()[0]
        payload = {"invoice": invoice.pk, "amount_paid": "400.00", "payment_method": "cash", "idempotency_key": str(uuid4())}
        first = self.client.post("/api/v1/payments/", payload, format="json")
        second = self.client.post("/api/v1/payments/", payload, format="json")
        self.assertEqual(first.status_code, 201, first.data)
        self.assertEqual(second.status_code, 201, second.data)
        self.assertEqual(first.data["id"], second.data["id"])
        self.assertEqual(Payment.objects.filter(invoice=invoice).count(), 1)

    def test_payment_and_invoice_api_cannot_edit_financial_history(self):
        invoice = self.generate()[0]
        payment = record_payment(invoice=invoice, amount_paid=100, payment_method="cash", received_by=self.admin)
        edited_payment = self.client.patch(f"/api/v1/payments/{payment.pk}/", {"amount_paid": "200.00"}, format="json")
        edited_invoice = self.client.patch(f"/api/v1/invoices/{invoice.pk}/", {"amount": "900.00"}, format="json")
        self.assertEqual(edited_payment.status_code, 405)
        self.assertEqual(edited_invoice.status_code, 405)
        payment.refresh_from_db()
        invoice.refresh_from_db()
        self.assertEqual(payment.amount_paid, Decimal("100.00"))
        self.assertEqual(invoice.balance, Decimal("300.00"))

    def test_payment_creation_requires_collection_permission(self):
        invoice = self.generate()[0]
        self.role.permissions.remove(RBACPermission.objects.get(code="fees.collect_payment"))
        response = self.client.post("/api/v1/payments/", {"invoice": invoice.pk, "amount_paid": "10", "payment_method": "cash"}, format="json")
        self.assertEqual(response.status_code, 403)
        self.assertFalse(Payment.objects.exists())

    def test_foreign_institution_invoice_cannot_be_selected_for_payment(self):
        other = Tenant.objects.create(name="Other billing school")
        foreign = Invoice.objects.create(tenant=other, student=self.student, invoice_number="FOREIGN-INVOICE", month=8, year=2026, billing_month=8, billing_year=2026, due_date=self.today, amount=400, final_amount=400, balance=400)
        response = self.client.post("/api/v1/payments/", {"invoice": foreign.pk, "amount_paid": "100", "payment_method": "cash"}, format="json")
        self.assertEqual(response.status_code, 400, response.data)
        self.assertFalse(Payment.objects.exists())
        foreign.refresh_from_db()
        self.assertEqual(foreign.balance, Decimal("400.00"))

    def test_manual_shamsi_invoice_records_ledger_and_rejects_duplicates(self):
        payload = {"enrollment": self.enrollment.pk, "month": 5, "year": 1405, "due_date": "1405-05-20", "amount": "400", "discount": "50"}
        first = self.client.post("/api/v1/invoices/", payload, format="json")
        duplicate = self.client.post("/api/v1/invoices/", payload, format="json")
        self.assertEqual(first.status_code, 201, first.data)
        self.assertEqual(duplicate.status_code, 400, duplicate.data)
        invoice = Invoice.objects.get(enrollment=self.enrollment)
        self.assertEqual(invoice.balance, Decimal("350.00"))
        self.assertEqual(sum(row.debit - row.credit for row in StudentLedgerEntry.objects.filter(invoice=invoice)), Decimal("350.00"))

    def test_generation_api_rejects_calendar_change_and_is_repeatable(self):
        changed = self.client.post("/api/v1/invoices/generate-monthly/", {"month": 5, "year": 1405, "period_calendar": "gregorian"}, format="json")
        self.assertEqual(changed.status_code, 400)
        payload = {"month": 5, "year": 1405, "period_calendar": "shamsi", "enrollment": self.enrollment.pk}
        first = self.client.post("/api/v1/invoices/generate-monthly/", payload, format="json")
        second = self.client.post("/api/v1/invoices/generate-monthly/", payload, format="json")
        self.assertEqual(first.status_code, 201, first.data)
        self.assertEqual(second.status_code, 201, second.data)
        self.assertEqual(len(first.data), 1)
        self.assertEqual(second.data, [])
        self.assertIn("Shamsi", first.data[0]["period_label"])

    def test_overpayment_rolls_back_discount_and_ledger(self):
        invoice = self.generate()[0]
        initial_entries = StudentLedgerEntry.objects.count()
        with self.assertRaises(ValueError):
            record_payment(invoice=invoice, amount_paid=400, discount_amount=100, payment_method="cash", received_by=self.admin)
        invoice.refresh_from_db()
        self.assertEqual(invoice.discount, Decimal("0.00"))
        self.assertEqual(invoice.balance, Decimal("400.00"))
        self.assertEqual(StudentLedgerEntry.objects.count(), initial_entries)
        self.assertFalse(Payment.objects.exists())

    def test_non_finite_payment_amounts_are_rejected_without_changes(self):
        invoice = self.generate()[0]
        for value in ("NaN", "Infinity", "-Infinity", "1000000000000"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                record_payment(invoice=invoice, amount_paid=value, payment_method="cash", received_by=self.admin)
        self.assertFalse(Payment.objects.exists())

    def test_revenue_summary_uses_shamsi_current_month_and_excludes_cancelled_invoices(self):
        year, month, _ = to_shamsi(self.today)
        self.generate(month, year, period_calendar=CALENDAR_SHAMSI)
        cancelled = self.generate(month + 1, year, period_calendar=CALENDAR_SHAMSI)[0]
        cancel_invoice(invoice=cancelled, user=self.admin)
        response = self.client.get("/api/v1/invoices/revenue-summary/")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["expected_monthly_revenue"], Decimal("400.00"))
        self.assertEqual(sum(row["expected"] for row in response.data["revenue_by_course"]), Decimal("400.00"))


    def test_negative_or_non_finite_discount_api_returns_validation_error(self):
        invoice = self.generate()[0]
        for amount in ("-1", "NaN", "Infinity"):
            with self.subTest(amount=amount):
                response = self.client.post(f"/api/v1/invoices/{invoice.pk}/apply-discount/", {"amount": amount}, format="json")
                self.assertEqual(response.status_code, 400, response.data)
        invoice.refresh_from_db()
        self.assertEqual(invoice.balance, Decimal("400.00"))


    def test_dropped_enrollment_cancels_unpaid_future_charges(self):
        invoice = self.generate(6, 1405, period_calendar=CALENDAR_SHAMSI)[0]
        transition_enrollment(self.enrollment, status=Enrollment.Status.DROPPED, user=self.admin)
        invoice.refresh_from_db()
        self.assertEqual(invoice.status, Invoice.Status.CANCELLED)
        self.assertEqual(invoice.balance, Decimal("0.00"))
        self.assertEqual(sum(row.debit - row.credit for row in StudentLedgerEntry.objects.filter(invoice=invoice)), Decimal("0.00"))

    def test_reactivated_enrollment_can_be_billed_for_new_periods(self):
        self.generate()
        transition_enrollment(self.enrollment, status=Enrollment.Status.COMPLETED, user=self.admin)
        transition_enrollment(self.enrollment, status=Enrollment.Status.ACTIVE, user=self.admin)
        generated = self.generate(9, 2026)
        self.assertEqual(len(generated), 1)
        self.assertEqual(generated[0].balance, Decimal("400.00"))


class ConcurrentBillingTests(TransactionTestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name="Concurrent billing school")
        self.role = Role.objects.create(tenant=self.tenant, name="Cashier", slug="cashier")
        for action in ("view", "create", "collect_payment"):
            permission, _ = RBACPermission.objects.get_or_create(code=f"fees.{action}", defaults={"module": "fees", "action": action, "label": action})
            self.role.permissions.add(permission)
        self.user = User.objects.create(username="concurrent-cashier", tenant=self.tenant, role=self.role)
        student_user = User.objects.create(username="concurrent-student", tenant=self.tenant)
        student = Students.objects.create(tenant=self.tenant, user=student_user, name="Concurrent student", f_name="Guardian", role_number="CONCURRENT-1", parent_mobile_number="555", address="Test")
        course = Course.objects.create(tenant=self.tenant, name="Concurrent course", code="CONCURRENT")
        batch = Classes.objects.create(tenant=self.tenant, course=course, name="Concurrent class", subjects="English", startDate=date(2026, 1, 1), endDate=date(2026, 12, 31))
        self.enrollment = Enrollment.objects.create(tenant=self.tenant, student=student, course=course, batch=batch, enrollment_date=date(2026, 1, 1))
        FeePlan.objects.create(tenant=self.tenant, course=course, monthly_fee=400, currency="AFN")

    def concurrent_posts(self, url, payload):
        from concurrent.futures import ThreadPoolExecutor
        from threading import Barrier
        from django.db import connections
        gate = Barrier(2)
        def post(_):
            client = APIClient()
            client.force_authenticate(user=self.user)
            try:
                gate.wait(timeout=10)
                response = client.post(url, payload, format="json")
                return response.status_code
            finally:
                connections.close_all()
        with ThreadPoolExecutor(max_workers=2) as executor:
            return list(executor.map(post, range(2)))

    def test_concurrent_generation_and_payment_retries_do_not_double_charge(self):
        payload = {"enrollment": self.enrollment.pk, "month": 5, "year": 1405, "period_calendar": "shamsi"}
        statuses = self.concurrent_posts("/api/v1/invoices/generate-monthly/", payload)
        self.assertTrue(all(status in (201, 409) for status in statuses), statuses)
        client = APIClient()
        client.force_authenticate(user=self.user)
        retry = client.post("/api/v1/invoices/generate-monthly/", payload, format="json")
        self.assertEqual(retry.status_code, 201, retry.data)
        self.assertEqual(Invoice.objects.filter(enrollment=self.enrollment).count(), 1)
        invoice = Invoice.objects.get(enrollment=self.enrollment)
        self.assertEqual(StudentLedgerEntry.objects.filter(invoice=invoice).count(), 1)
        payment_payload = {"invoice": invoice.pk, "amount_paid": "100", "payment_method": "cash", "idempotency_key": str(uuid4())}
        payment_statuses = self.concurrent_posts("/api/v1/payments/", payment_payload)
        self.assertTrue(all(status in (201, 409) for status in payment_statuses), payment_statuses)
        retry = client.post("/api/v1/payments/", payment_payload, format="json")
        self.assertEqual(retry.status_code, 201, retry.data)
        invoice.refresh_from_db()
        self.assertEqual(Payment.objects.filter(invoice=invoice).count(), 1)
        self.assertEqual(invoice.paid_amount, Decimal("100.00"))
        self.assertEqual(invoice.balance, Decimal("300.00"))
        self.assertEqual(sum(row.debit - row.credit for row in StudentLedgerEntry.objects.filter(invoice=invoice)), Decimal("300.00"))
