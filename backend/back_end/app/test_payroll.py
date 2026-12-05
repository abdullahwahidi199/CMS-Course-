from datetime import date
from decimal import Decimal
from unittest.mock import patch
from uuid import uuid4

from django.core.exceptions import ValidationError as ModelValidationError
from django.db import IntegrityError, transaction
from django.db.backends.postgresql.base import DatabaseWrapper as PostgreSQLDatabaseWrapper
from django.db.models import Sum
from django.db.models.query import QuerySet
from django.db.models.deletion import ProtectedError
from django.test import TestCase
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.test import APIClient

from .models import (
    Classes, Course, Enrollment, EnrollmentBillingProfile, Expenses, FeePlan, Invoice,
    Payment, PayrollAdjustment, PayrollContribution, PayrollRecord, SalaryAdvance, SalaryAgreement,
    SalaryPayment, SalaryProfile, Staff, StudentLedgerEntry, Students, Teachers, Tenant,
    TuitionPaymentAllocation, TuitionPaymentAdjustment, User,
)
from .rbac import seed_permissions_and_roles, Role
from .services.billing_service import record_payment
from .services.payroll_collections import allocate_collection, adjust_collection
from .services import payroll_service as service
from .services.payroll_reporting import payroll_report
from .shamsi import to_shamsi

D = Decimal


class PayrollTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.tenant = Tenant.objects.create(name="Payroll center", notification_settings={"calendar_settings": {"default_calendar": "gregorian"}})
        seed_permissions_and_roles(cls.tenant)
        cls.role = Role.objects.get(tenant=cls.tenant, slug="admin")
        cls.actor = User.objects.create(username="payroll-admin", tenant=cls.tenant, role=cls.role)
        cls.course = Course.objects.create(tenant=cls.tenant, name="English", code="PAY-ENG")
        cls.classes = []
        for name in ("English A", "English B", "Computer A"):
            cls.classes.append(Classes.objects.create(tenant=cls.tenant, course=cls.course, name=name, subjects=name,
                startDate=date(2025, 1, 1), endDate=date(2027, 12, 31)))
        cls.plan = FeePlan.objects.create(tenant=cls.tenant, course=cls.course, monthly_fee=1000, currency="AFN")
        cls.teacher = Teachers.objects.create(tenant=cls.tenant, full_name="Ahmad", phone_number="0700000000",
            email_address="ahmad@example.test", subject="Teacher",
            user=User.objects.create(username="payroll-ahmad", tenant=cls.tenant))
        cls.profile = service.create_profile(actor=cls.actor, teacher=cls.teacher)
        service.configure_agreement(actor=cls.actor, profile=cls.profile, salary_type="percentage",
            effective_from=date(2026, 1, 1), reason="Primary teacher agreement")
        for batch, share in zip(cls.classes, (40, 50, 35)):
            service.configure_class_share(actor=cls.actor, profile=cls.profile, batch=batch, percentage=share,
                effective_from=date(2026, 1, 1), reason="Agreed individual class share")
        cls.fixed_teacher = Teachers.objects.create(tenant=cls.tenant, full_name="Bilal", phone_number="0700000001",
            email_address="bilal@example.test", subject="Teacher",
            user=User.objects.create(username="payroll-bilal", tenant=cls.tenant))
        cls.fixed = service.create_profile(actor=cls.actor, teacher=cls.fixed_teacher)
        service.configure_agreement(actor=cls.actor, profile=cls.fixed, salary_type="fixed", fixed_amount=10000,
            effective_from=date(2026, 1, 1), reason="Fixed monthly agreement")
        cls.staff = Staff.objects.create(tenant=cls.tenant, name="Receptionist", role="Receptionist", phone_number="0700000002")
        cls.staff_profile = service.create_profile(actor=cls.actor, staff=cls.staff)
        service.configure_agreement(actor=cls.actor, profile=cls.staff_profile, salary_type="fixed", fixed_amount=8000,
            effective_from=date(2026, 1, 1), reason="Staff monthly agreement")

    def setUp(self):
        self.clock = patch("django.utils.timezone.localdate", return_value=date(2026, 12, 31))
        self.clock.start()
        self.addCleanup(self.clock.stop)
        self.client = APIClient()
        self.client.force_authenticate(self.actor)
        self.sequence = 0

    def invoice(self, batch=0, tuition="1000", other="0", discount="0", currency="AFN", month=1):
        self.sequence += 1
        student = Students.objects.create(tenant=self.tenant, name=f"Student {self.sequence}", f_name="Guardian",
            parent_mobile_number="0700", address="Kabul",
            user=User.objects.create(username=f"pay-student-{self.sequence}", tenant=self.tenant))
        enrollment = Enrollment.objects.create(tenant=self.tenant, student=student, batch=self.classes[batch], course=self.course,
            enrollment_date=date(2026, 1, 1))
        EnrollmentBillingProfile.objects.create(tenant=self.tenant, created_by=self.actor, enrollment=enrollment,
            fee_plan=self.plan, monthly_fee=tuition, currency=currency)
        total = D(tuition) + D(other) - D(discount)
        return Invoice.objects.create(tenant=self.tenant, created_by=self.actor, invoice_number=f"PAY-INV-{self.sequence}",
            student=student, enrollment=enrollment, batch=enrollment.batch, course=self.course,
            month=month, year=2026, billing_month=month, billing_year=2026,
            monthly_fee=tuition, amount=D(tuition) + D(other), discount=discount,
            final_amount=total, total_amount=total, balance=total, due_date=date(2026, month, 5))

    def collect(self, invoice=None, cash="1000", day=date(2026, 1, 15)):
        return record_payment(invoice=invoice or self.invoice(), amount_paid=cash, payment_method="cash",
                              received_by=self.actor, payment_date=day)

    def generate(self, month=1, profile=None, year=2026, calendar="gregorian"):
        return service.generate_payroll(actor=self.actor, month=month, year=year, period_calendar=calendar,
                                        profile_ids=[(profile or self.profile).pk])[0][0]

    def finalize(self, record):
        record = service.transition_payroll(actor=self.actor, record=record, action="submit")
        return service.transition_payroll(actor=self.actor, record=record, action="approve")

    def adjustment(self, kind, cash, month=1, advance=None, profile=None):
        row = service.create_adjustment(actor=self.actor, profile=profile or self.profile, kind=kind, amount_paid=cash,
            currency="AFN", adjustment_date=date(2026, month, 20), reason="Approved financial adjustment", advance=advance)
        return service.transition_adjustment(actor=self.actor, adjustment=row, action="approve")

    def refund(self, payment, cash, tuition=None, day=date(2026, 2, 10), kind="refund", key=None):
        return adjust_collection(actor=self.actor, payment=payment, kind=kind, amount_paid=cash,
            tuition_amount=tuition if tuition is not None else cash, adjustment_date=day,
            reason="Documented tuition refund", idempotency_key=key or uuid4())

    def with_postgres_profile_lock_checks(self, operation):
        # Compile actual service queries for PostgreSQL while executing against
        # the isolated test DB. SQLite alone does not enforce row locking.
        postgres = PostgreSQLDatabaseWrapper({"NAME": "payroll_lock_compilation"})
        statements = []
        fetch_all = QuerySet._fetch_all

        def capture_profile_locks(queryset):
            if queryset.model is SalaryProfile and queryset.query.select_for_update:
                sql, _ = queryset.query.get_compiler(connection=postgres).as_sql()
                statements.append(sql)
            return fetch_all(queryset)

        with patch.object(postgres, "get_autocommit", return_value=False), patch.object(QuerySet, "_fetch_all", capture_profile_locks):
            result = operation()

        self.assertTrue(statements, "Expected the salary operation to lock its profile.")
        for sql in statements:
            self.assertRegex(sql, r'FOR UPDATE OF "app_salaryprofile"\s*$',
                "Salary locks must exclude the nullable teacher and staff joins.")
        return result

    def test_api_creates_staff_salary_with_postgres_profile_lock(self):
        staff = Staff.objects.create(tenant=self.tenant, name="New receptionist",
            role="Receptionist", phone_number="0700000003")
        profile = service.create_profile(actor=self.actor, staff=staff)
        self.assertIsNone(profile.teacher_id)

        response = self.with_postgres_profile_lock_checks(lambda: self.client.post(
            "/api/v1/salary-agreements/",
            {"profile": profile.pk, "salary_type": "fixed", "fixed_amount": "8500.00",
             "currency": "AFN", "effective_from": "2026-02-01",
             "reason": "Initial staff salary agreement"}, format="json"))

        self.assertEqual(response.status_code, 201, response.data)
        agreement = profile.agreements.get()
        self.assertEqual(agreement.fixed_amount, D("8500.00"))
        self.assertEqual(agreement.tenant_id, self.tenant.pk)

    def test_api_updates_teacher_salary_with_postgres_profile_lock(self):
        self.assertIsNone(self.fixed.staff_id)
        previous = self.fixed.agreements.get()

        response = self.with_postgres_profile_lock_checks(lambda: self.client.post(
            "/api/v1/salary-agreements/",
            {"profile": self.fixed.pk, "salary_type": "fixed", "fixed_amount": "12000.00",
             "currency": "AFN", "effective_from": "2026-02-01",
             "reason": "Agreed teacher salary increase"}, format="json"))

        self.assertEqual(response.status_code, 201, response.data)
        previous.refresh_from_db()
        self.assertEqual(previous.effective_to, date(2026, 1, 31))
        self.assertEqual(self.fixed.agreements.get(pk=response.data["id"]).fixed_amount, D("12000.00"))

    def test_complete_three_employee_scenario(self):
        for batch, cash in ((0, "20000"), (1, "18000"), (2, "30000")):
            self.collect(self.invoice(batch=batch, tuition=cash), cash=cash)
        created, _ = service.generate_payroll(actor=self.actor, month=1, year=2026, period_calendar="gregorian")
        rows = {item.profile_id: item for item in created}
        self.assertEqual(rows[self.profile.pk].net_payable, D("27500.00"))
        self.assertEqual(rows[self.fixed.pk].net_payable, D("10000.00"))
        self.assertEqual(rows[self.staff_profile.pk].net_payable, D("8000.00"))
        self.assertEqual(len(rows[self.profile.pk].calculation_snapshot["class_breakdown"]), 3)

    def test_january_collection_is_january_payroll(self):
        payment = self.collect()
        record = self.generate()
        self.assertEqual(record.net_payable, D("400.00"))
        self.assertEqual(record.contributions.get().collection_date, payment.payment_date)

    def test_late_january_tuition_belongs_to_february(self):
        self.collect(day=date(2026, 2, 5))
        self.assertEqual(self.generate().net_payable, D("0.00"))
        record = self.generate(month=2)
        self.assertEqual(record.net_payable, D("400.00"))
        self.assertEqual(record.contributions.get().snapshot["academic_month"], 1)

    def test_partial_collections_are_split_across_months(self):
        invoice = self.invoice()
        self.collect(invoice, "500", date(2026, 1, 15))
        self.collect(invoice, "500", date(2026, 2, 5))
        self.assertEqual(self.generate().net_payable, D("200.00"))
        self.assertEqual(self.generate(month=2).net_payable, D("200.00"))

    def test_unpaid_tuition_does_not_generate_salary(self):
        self.invoice(tuition="100000")
        self.assertEqual(self.generate().net_payable, D("0.00"))

    def test_different_student_tuition_and_distinct_student_count(self):
        self.collect(self.invoice(tuition="750"), "750")
        self.collect(self.invoice(tuition="1250"), "1250")
        record = self.generate()
        self.assertEqual(record.net_payable, D("800.00"))
        self.assertEqual(record.calculation_snapshot["class_breakdown"][0]["contributing_students"], 2)

    def test_discount_is_not_subtracted_twice(self):
        self.collect(self.invoice(discount="200"), "800")
        self.assertEqual(self.generate().net_payable, D("320.00"))

    def test_partial_collection_student_count_is_distinct(self):
        invoice = self.invoice()
        self.collect(invoice, "300")
        self.collect(invoice, "700")
        row = self.generate()
        self.assertEqual(row.calculation_snapshot["class_breakdown"][0]["contributing_students"], 1)

    def test_mixed_fee_payment_requires_manual_allocation(self):
        payment = self.collect(self.invoice(other="200"), "1200")
        self.assertFalse(TuitionPaymentAllocation.objects.filter(payment=payment).exists())
        with self.assertRaises(ValidationError):
            self.generate()
        allocate_collection(actor=self.actor, payment=payment, tuition_amount="1000", currency="AFN", reason="Registration fee 200, tuition 1000")
        self.assertEqual(self.generate().net_payable, D("400.00"))

    def test_legacy_payment_without_class_requires_verified_enrollment(self):
        invoice = self.invoice()
        payment = Payment.objects.create(tenant=self.tenant, created_by=self.actor, invoice=invoice,
            payment_date=date(2026, 1, 15), amount=1000, amount_paid=1000, payment_method="cash",
            receipt_number="LEGACY-1", received_by=self.actor)
        allocate_collection(actor=self.actor, payment=payment, tuition_amount=1000, currency="AFN", reason="Verified original invoice enrollment")
        self.assertEqual(self.generate().net_payable, D("400.00"))

    def test_allocation_cannot_exceed_cash_or_tuition(self):
        payment = self.collect(self.invoice(other="200"), "1200")
        for invalid in ("1201", "1100", "-1"):
            with self.assertRaises(ValidationError):
                allocate_collection(actor=self.actor, payment=payment, tuition_amount=invalid, currency="AFN", reason="Invalid allocation")

    def test_unrelated_enrollment_cannot_receive_allocation(self):
        payment = self.collect(self.invoice(other="200"), "1200")
        other = self.invoice().enrollment
        with self.assertRaises(ValidationError):
            allocate_collection(actor=self.actor, payment=payment, tuition_amount=1000, currency="AFN",
                                reason="Wrong enrollment", enrollment=other)

    def test_refund_is_in_adjustment_month_and_preserves_original(self):
        payment = self.collect()
        january = self.finalize(self.generate())
        self.refund(payment, "500")
        february = self.generate(month=2)
        self.assertEqual(february.net_payable, D("-200.00"))
        january.refresh_from_db()
        payment.refresh_from_db()
        self.assertEqual(january.net_payable, D("400.00"))
        self.assertEqual(payment.amount_paid, D("1000.00"))
        self.assertEqual(payment.payment_date, date(2026, 1, 15))
        self.assertEqual(payment.invoice.paid_amount, D("500.00"))
        self.assertEqual(payment.invoice.balance, D("500.00"))
        self.assertEqual(StudentLedgerEntry.objects.filter(payment=payment, transaction_type="refund").get().debit, D("500.00"))

    def test_same_month_refund_reduces_net_collection(self):
        payment = self.collect()
        self.refund(payment, "250", day=date(2026, 1, 20))
        record = self.generate()
        self.assertEqual(record.net_payable, D("300.00"))
        self.assertEqual(record.calculation_snapshot["class_breakdown"][0]["refunded_tuition"], "250.00")

    def test_reversal_and_cancellation_are_traceable(self):
        for kind in ("reversal", "cancellation"):
            payment = self.collect()
            self.refund(payment, "1000", day=date(2026, 1, 25), kind=kind)
        self.assertEqual(self.generate().net_payable, D("0.00"))
        self.assertEqual(TuitionPaymentAdjustment.objects.count(), 2)
        self.assertEqual(Payment.objects.count(), 2)

    def test_refund_uses_original_percentage_after_agreement_change(self):
        payment = self.collect()
        self.finalize(self.generate())
        service.configure_class_share(actor=self.actor, profile=self.profile, batch=self.classes[0], percentage=60,
            effective_from=date(2026, 2, 1), reason="Future share change")
        self.refund(payment, "500")
        record = self.generate(month=2)
        self.assertEqual(record.net_payable, D("-200.00"))
        self.assertEqual(record.contributions.get().percentage, D("40.00"))

    def test_refunds_after_switch_to_fixed_keep_original_percentage(self):
        payment = self.collect()
        self.finalize(self.generate())
        service.configure_agreement(actor=self.actor, profile=self.profile, salary_type="fixed", fixed_amount=10000,
            effective_from=date(2026, 2, 1), reason="New fixed agreement")
        self.refund(payment, "500")
        record = self.generate(month=2)
        self.assertEqual(record.base_amount, D("10000.00"))
        self.assertEqual(record.percentage_amount, D("-200.00"))

    def test_cumulative_refunds_never_exceed_original_and_idempotency(self):
        payment = self.collect()
        key = uuid4()
        row = self.refund(payment, "500", key=key)
        self.assertEqual(self.refund(payment, "500", key=key).pk, row.pk)
        with self.assertRaises(ValidationError):
            self.refund(payment, "501")

    def test_non_tuition_refund_does_not_deduct_teacher_earnings(self):
        payment = self.collect(self.invoice(other="200"), "1200")
        allocate_collection(actor=self.actor, payment=payment, tuition_amount=1000, currency="AFN", reason="Verified fee split")
        self.refund(payment, "200", tuition="0")
        self.assertEqual(self.generate().net_payable, D("400.00"))
        self.assertEqual(self.generate(month=2).net_payable, D("0.00"))

    def test_decimal_round_half_up_and_refund_rounding(self):
        service.configure_class_share(actor=self.actor, profile=self.profile, batch=self.classes[0], percentage=50,
            effective_from=date(2026, 2, 1), reason="Half share")
        payment = self.collect(self.invoice(tuition="0.03"), "0.03", date(2026, 2, 5))
        original = self.finalize(self.generate(month=2))
        self.assertEqual(original.net_payable, D("0.02"))
        for index in range(3):
            self.refund(payment, "0.01", day=date(2026, 3, 5 + index))
        self.assertEqual(self.generate(month=3).net_payable, D("-0.02"))

    def test_fixed_proration_and_future_amount_history(self):
        service.configure_agreement(actor=self.actor, profile=self.fixed, salary_type="fixed", fixed_amount=20000,
            effective_from=date(2026, 1, 16), reason="Mid-month promotion")
        record = self.generate(profile=self.fixed)
        self.assertEqual(record.base_amount, D("15161.29"))
        snapshot = record.calculation_snapshot
        self.finalize(record)
        service.configure_agreement(actor=self.actor, profile=self.fixed, salary_type="fixed", fixed_amount=30000,
            effective_from=date(2026, 2, 1), reason="Future promotion")
        record.refresh_from_db()
        self.assertEqual(record.calculation_snapshot, snapshot)
        self.assertEqual(self.generate(month=2, profile=self.fixed).net_payable, D("30000.00"))

    def test_fixed_teacher_is_not_automatically_paid_a_percentage(self):
        self.classes[0].teachers.add(self.fixed_teacher)
        service.configure_class_share(actor=self.actor, profile=self.fixed, batch=self.classes[0], percentage=10,
            effective_from=date(2026, 1, 1), reason="Future percentage arrangement")
        self.collect()
        self.assertEqual(self.generate(profile=self.fixed).net_payable, D("10000.00"))

    def test_multiple_teachers_and_total_share_validation(self):
        service.configure_agreement(actor=self.actor, profile=self.fixed, salary_type="percentage",
            effective_from=date(2026, 2, 1), reason="Switch to percentage")
        service.configure_class_share(actor=self.actor, profile=self.fixed, batch=self.classes[0], percentage=60,
            effective_from=date(2026, 2, 1), reason="Co-teaching agreement")
        self.collect(day=date(2026, 2, 10))
        self.assertEqual(self.generate(month=2).net_payable, D("400.00"))
        self.assertEqual(self.generate(month=2, profile=self.fixed).net_payable, D("600.00"))
        with self.assertRaises(ValidationError):
            service.configure_class_share(actor=self.actor, profile=self.fixed, batch=self.classes[0], percentage=61,
                effective_from=date(2026, 3, 1), reason="Excessive combined share")

    def test_generated_snapshot_survives_future_agreement_edits(self):
        self.collect()
        record = self.generate()
        service.configure_class_share(actor=self.actor, profile=self.profile, batch=self.classes[0], percentage=50,
            effective_from=date(2026, 2, 1), reason="Future share")
        record.refresh_from_db()
        self.assertEqual(record.net_payable, D("400.00"))
        self.assertEqual(record.calculation_snapshot["class_breakdown"][0]["percentage"], "40.00")

    def test_finalized_period_rejects_backdated_agreement(self):
        self.finalize(self.generate())
        with self.assertRaises(ValidationError):
            service.configure_class_share(actor=self.actor, profile=self.profile, batch=self.classes[0], percentage=50,
                effective_from=date(2026, 1, 10), reason="Backdated change")

    def class_share_payload(self, **overrides):
        return {"profile": self.profile.pk, "batch": self.classes[0].pk, "percentage": "45.50",
                "effective_from": "2026-01-01", "effective_to": None,
                "reason": "Corrected individual class agreement", **overrides}

    def test_api_edit_class_percentage_reuses_agreement_and_records_previous_values(self):
        share = self.profile.class_agreements.get(batch=self.classes[0])
        count = self.profile.class_agreements.count()
        response = self.client.patch(f"/api/v1/teacher-class-salaries/{share.pk}/",
                                    self.class_share_payload(effective_to="2026-11-30"), format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["id"], share.pk)
        self.assertEqual(response.data["percentage"], "45.50")
        self.assertEqual(response.data["effective_to"], "2026-11-30")
        self.assertEqual(self.profile.class_agreements.count(), count)
        event = self.profile.audit_events.get(action="class_agreement_updated")
        self.assertEqual(event.data["previous"]["percentage"], "40.00")
        self.assertEqual(event.data["current"]["percentage"], "45.50")

    def test_api_edit_class_percentage_can_clear_end_date_and_save_zero(self):
        share = self.profile.class_agreements.get(batch=self.classes[0])
        service.close_agreement(actor=self.actor, agreement=share, effective_to=date(2026, 1, 31), reason="Temporary end")
        response = self.client.patch(f"/api/v1/teacher-class-salaries/{share.pk}/",
                                    self.class_share_payload(percentage="0.00"), format="json")
        self.assertEqual(response.status_code, 200, response.data)
        share.refresh_from_db()
        self.assertIsNone(share.effective_to)
        self.assertEqual(share.percentage, D("0.00"))

    def test_fixed_salary_teacher_can_still_edit_class_percentage(self):
        share = service.configure_class_share(actor=self.actor, profile=self.fixed, batch=self.classes[0],
            percentage=10, effective_from=date(2026, 1, 1), reason="Individual class agreement")
        response = self.client.patch(f"/api/v1/teacher-class-salaries/{share.pk}/",
                                    self.class_share_payload(profile=self.fixed.pk, percentage="15.00"), format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["percentage"], "15.00")
        self.assertEqual(self.generate(profile=self.fixed).base_amount, D("10000.00"))

    def test_edit_class_percentage_rejects_combined_shares_over_one_hundred(self):
        service.configure_class_share(actor=self.actor, profile=self.fixed, batch=self.classes[0],
            percentage=60, effective_from=date(2026, 1, 1), reason="Co-teacher share")
        share = self.profile.class_agreements.get(batch=self.classes[0])
        response = self.client.patch(f"/api/v1/teacher-class-salaries/{share.pk}/",
                                    self.class_share_payload(percentage="41.00"), format="json")
        self.assertEqual(response.status_code, 400, response.data)
        share.refresh_from_db()
        self.assertEqual(share.percentage, D("40.00"))
        self.assertFalse(self.profile.audit_events.filter(action="class_agreement_updated").exists())

    def test_edit_class_percentage_rejects_overlapping_versions(self):
        share = self.profile.class_agreements.get(batch=self.classes[0])
        service.configure_class_share(actor=self.actor, profile=self.profile, batch=self.classes[0],
            percentage=50, effective_from=date(2026, 2, 1), reason="Future share")
        response = self.client.patch(f"/api/v1/teacher-class-salaries/{share.pk}/",
                                    self.class_share_payload(), format="json")
        self.assertEqual(response.status_code, 400, response.data)
        share.refresh_from_db()
        self.assertEqual(share.effective_to, date(2026, 1, 31))
        self.assertEqual(share.percentage, D("40.00"))

    def test_edit_class_percentage_cannot_move_an_agreement_out_of_finalized_payroll(self):
        self.collect()
        record = self.finalize(self.generate())
        snapshot = record.calculation_snapshot
        share = self.profile.class_agreements.get(batch=self.classes[0])
        response = self.client.patch(f"/api/v1/teacher-class-salaries/{share.pk}/",
                                    self.class_share_payload(effective_from="2026-02-01"), format="json")
        self.assertEqual(response.status_code, 400, response.data)
        share.refresh_from_db()
        record.refresh_from_db()
        self.assertEqual(share.effective_from, date(2026, 1, 1))
        self.assertEqual(record.calculation_snapshot, snapshot)
        self.assertEqual(record.net_payable, D("400.00"))

    def test_edit_class_percentage_cannot_expand_into_finalized_payroll(self):
        self.finalize(self.generate())
        share = service.configure_class_share(actor=self.actor, profile=self.profile, batch=self.classes[0],
            percentage=50, effective_from=date(2026, 2, 1), reason="Future share")
        response = self.client.patch(f"/api/v1/teacher-class-salaries/{share.pk}/",
                                    self.class_share_payload(effective_from="2026-01-15"), format="json")
        self.assertEqual(response.status_code, 400, response.data)
        share.refresh_from_db()
        self.assertEqual(share.effective_from, date(2026, 2, 1))

    def test_edit_class_percentage_cannot_reassign_teacher_or_batch(self):
        share = self.profile.class_agreements.get(batch=self.classes[0])
        for override in ({"profile": self.fixed.pk}, {"batch": self.classes[1].pk}):
            with self.subTest(override=override):
                response = self.client.patch(f"/api/v1/teacher-class-salaries/{share.pk}/",
                                            self.class_share_payload(**override), format="json")
                self.assertEqual(response.status_code, 400, response.data)
        share.refresh_from_db()
        self.assertEqual(share.profile_id, self.profile.pk)
        self.assertEqual(share.batch_id, self.classes[0].pk)

    def test_edit_class_percentage_requires_permission_and_same_tenant(self):
        share = self.profile.class_agreements.get(batch=self.classes[0])
        self.client.force_authenticate(self.teacher.user)
        response = self.client.patch(f"/api/v1/teacher-class-salaries/{share.pk}/",
                                    self.class_share_payload(), format="json")
        self.assertEqual(response.status_code, 403)
        foreign = Tenant.objects.create(name="Foreign payroll center")
        seed_permissions_and_roles(foreign)
        stranger = User.objects.create(username="foreign-class-admin", tenant=foreign,
            role=Role.objects.get(tenant=foreign, slug="admin"))
        self.client.force_authenticate(stranger)
        response = self.client.patch(f"/api/v1/teacher-class-salaries/{share.pk}/",
                                    self.class_share_payload(), format="json")
        self.assertEqual(response.status_code, 404)

    def bulk_share_payload(self, **overrides):
        return {"profile": self.profile.pk, "batches": [batch.pk for batch in self.classes],
                "percentage": "45.50", "effective_from": "2026-02-01", "effective_to": None,
                "reason": "Same tuition share across assigned classes", **overrides}

    def post_bulk_share(self, **overrides):
        return self.client.post("/api/v1/teacher-class-salaries/bulk/",
                                self.bulk_share_payload(**overrides), format="json")

    def test_bulk_class_percentage_creates_and_updates_assigned_classes_together(self):
        self.fixed_teacher.classes.add(*self.classes)
        existing = service.configure_class_share(actor=self.actor, profile=self.fixed, batch=self.classes[0],
            percentage=10, effective_from=date(2026, 1, 1), reason="Original share")
        response = self.post_bulk_share(profile=self.fixed.pk, percentage="20.00", effective_from="2026-01-01")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["count"], 3)
        self.assertEqual({row["batch"] for row in response.data["agreements"]}, {batch.pk for batch in self.classes})
        self.assertEqual(self.fixed.class_agreements.count(), 3)
        self.assertEqual(set(self.fixed.class_agreements.values_list("percentage", flat=True)), {D("20.00")})
        existing.refresh_from_db()
        self.assertEqual(existing.percentage, D("20.00"))
        event = self.fixed.audit_events.get(action="class_agreement_updated")
        self.assertEqual(event.data["agreement_id"], existing.pk)
        self.assertEqual(event.data["previous"]["percentage"], "10.00")
        self.assertEqual(self.generate(profile=self.fixed).base_amount, D("10000.00"))

    def test_bulk_class_percentage_later_date_preserves_previous_versions(self):
        response = self.post_bulk_share(effective_to="2026-03-31")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(self.profile.class_agreements.count(), 6)
        previous = list(self.profile.class_agreements.filter(effective_from=date(2026, 1, 1)).order_by("batch_id"))
        self.assertEqual([row.percentage for row in previous], [D("40.00"), D("50.00"), D("35.00")])
        self.assertTrue(all(row.effective_to == date(2026, 1, 31) for row in previous))
        self.assertTrue(all(row["percentage"] == "45.50" and row["effective_to"] == "2026-03-31"
                            for row in response.data["agreements"]))

    def test_bulk_class_percentage_same_date_accepts_zero_and_one_hundred_without_duplicates(self):
        for percentage in ("0.00", "100.00"):
            with self.subTest(percentage=percentage):
                response = self.post_bulk_share(percentage=percentage, effective_from="2026-01-01")
                self.assertEqual(response.status_code, 200, response.data)
                self.assertEqual(self.profile.class_agreements.count(), 3)
                self.assertEqual(set(self.profile.class_agreements.values_list("percentage", flat=True)), {D(percentage)})

    def test_bulk_class_percentage_failure_on_last_class_rolls_back_all_changes(self):
        service.configure_class_share(actor=self.actor, profile=self.fixed, batch=self.classes[-1],
            percentage=60, effective_from=date(2026, 1, 1), reason="Co-teacher share")
        audit_count = self.profile.audit_events.count()
        response = self.post_bulk_share()
        self.assertEqual(response.status_code, 400, response.data)
        self.assertIn(self.classes[-1].name, str(response.data))
        self.assertIn("No class percentages were changed", str(response.data))
        self.assertEqual(self.profile.class_agreements.count(), 3)
        self.assertEqual(self.profile.audit_events.count(), audit_count)
        self.assertEqual(list(self.profile.class_agreements.order_by("batch_id").values_list("percentage", "effective_to")),
                         [(D("40.00"), None), (D("50.00"), None), (D("35.00"), None)])

    def test_bulk_class_percentage_scheduled_conflict_rolls_back_earlier_classes(self):
        service.configure_class_share(actor=self.actor, profile=self.profile, batch=self.classes[-1],
            percentage=50, effective_from=date(2026, 3, 1), reason="Scheduled share")
        previous = list(self.profile.class_agreements.order_by("pk").values())
        audit_count = self.profile.audit_events.count()
        response = self.post_bulk_share()
        self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(list(self.profile.class_agreements.order_by("pk").values()), previous)
        self.assertEqual(self.profile.audit_events.count(), audit_count)

    def test_bulk_class_percentage_preserves_finalized_payroll(self):
        record = self.finalize(self.generate())
        snapshot = record.calculation_snapshot
        previous = list(self.profile.class_agreements.order_by("pk").values())
        response = self.post_bulk_share(effective_from="2026-01-01")
        self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(list(self.profile.class_agreements.order_by("pk").values()), previous)
        record.refresh_from_db()
        self.assertEqual(record.calculation_snapshot, snapshot)

    def test_bulk_class_percentage_rejects_invalid_values_without_saving(self):
        audit_count = self.profile.audit_events.count()
        for override in ({"percentage": "-0.01"}, {"percentage": "100.01"}, {"percentage": "NaN"},
                         {"percentage": "40.123"}, {"reason": " "}, {"batches": []},
                         {"batches": [self.classes[0].pk, self.classes[0].pk]},
                         {"batches": [1.5]}, {"effective_to": "2026-01-01"},
                         {"effective_from": "not-a-date"}, {"profile": self.staff_profile.pk}):
            with self.subTest(override=override):
                response = self.post_bulk_share(**override)
                self.assertEqual(response.status_code, 400, response.data)
                self.assertEqual(self.profile.class_agreements.count(), 3)
                self.assertEqual(self.profile.audit_events.count(), audit_count)

    def test_bulk_class_percentage_rejects_unassigned_inactive_archived_and_foreign_classes(self):
        unassigned = Classes.objects.create(tenant=self.tenant, course=self.course, name="Unassigned",
            subjects="English", startDate=date(2025, 1, 1), endDate=date(2027, 12, 31))
        foreign = Tenant.objects.create(name="Foreign classes")
        foreign_batch = Classes.objects.create(tenant=foreign, name="Foreign",
            subjects="English", startDate=date(2025, 1, 1), endDate=date(2027, 12, 31))
        self.classes[1].is_active = False
        self.classes[1].save(update_fields=["is_active"])
        self.classes[2].archive()
        audit_count = self.profile.audit_events.count()
        for batch_id in (unassigned.pk, foreign_batch.pk, self.classes[1].pk, self.classes[2].pk, 999999):
            with self.subTest(batch_id=batch_id):
                response = self.post_bulk_share(batches=[self.classes[0].pk, batch_id])
                self.assertEqual(response.status_code, 400, response.data)
                self.assertEqual(self.profile.class_agreements.count(), 3)
                self.assertEqual(self.profile.audit_events.count(), audit_count)

    def test_bulk_class_percentage_requires_permission_for_every_operation(self):
        unconfigured = Classes.objects.create(tenant=self.tenant, course=self.course, name="New assignment",
            subjects="English", startDate=date(2025, 1, 1), endDate=date(2027, 12, 31))
        self.teacher.classes.add(unconfigured)
        previous = list(self.profile.class_agreements.order_by("pk").values())
        audit_count = self.profile.audit_events.count()
        for permission in ("payroll.create_agreements", "payroll.update_agreements"):
            with self.subTest(permission=permission):
                role = Role.objects.create(tenant=self.tenant, name=permission, slug=permission.replace(".", "-"))
                role.permissions.add(*self.role.permissions.filter(code__in=["payroll.view", permission]))
                user = User.objects.create(username=permission, tenant=self.tenant, role=role)
                self.client.force_authenticate(user)
                response = self.post_bulk_share(batches=[self.classes[0].pk, unconfigured.pk])
                self.assertEqual(response.status_code, 403, response.data)
                self.assertEqual(list(self.profile.class_agreements.order_by("pk").values()), previous)
                self.assertEqual(self.profile.audit_events.count(), audit_count)

    def test_bulk_class_percentage_requires_payroll_access_and_same_institution(self):
        self.client.force_authenticate(self.teacher.user)
        self.assertEqual(self.post_bulk_share().status_code, 403)
        foreign = Tenant.objects.create(name="Foreign bulk payroll")
        seed_permissions_and_roles(foreign)
        stranger = User.objects.create(username="foreign-bulk-admin", tenant=foreign,
            role=Role.objects.get(tenant=foreign, slug="admin"))
        self.client.force_authenticate(stranger)
        response = self.post_bulk_share()
        self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(self.profile.class_agreements.count(), 3)

    def test_profile_assignments_include_batch_lifecycle_for_class_selection(self):
        self.classes[1].is_active = False
        self.classes[1].save(update_fields=["is_active"])
        self.classes[2].archive()
        response = self.client.get(f"/api/v1/salary-profiles/{self.profile.pk}/")
        self.assertEqual(response.status_code, 200, response.data)
        assigned = {item["id"]: item for item in response.data["assigned_classes"]}
        self.assertTrue(assigned[self.classes[0].pk]["is_active"])
        self.assertFalse(assigned[self.classes[1].pk]["is_active"])
        self.assertTrue(assigned[self.classes[2].pk]["is_archived"])
        self.assertEqual(self.client.get(
            f"/api/v1/salary-profiles/{self.fixed.pk}/").data["assigned_classes"], [])

    def test_bonus_and_deduction_need_approval(self):
        self.collect()
        pending = service.create_adjustment(actor=self.actor, profile=self.profile, kind="bonus", amount_paid=100,
            currency="AFN", adjustment_date=date(2026, 1, 20), reason="Pending bonus")
        self.adjustment("deduction", "50")
        record = self.generate()
        self.assertEqual(record.net_payable, D("350.00"))
        service.transition_adjustment(actor=self.actor, adjustment=pending, action="approve")
        record = service.recalculate_payroll(actor=self.actor, record=record, reason="Include approved bonus")
        self.assertEqual(record.net_payable, D("450.00"))

    def test_advance_recovery_across_months_and_no_duplicate_expenses(self):
        advance = service.issue_advance(actor=self.actor, profile=self.fixed, amount_paid=3000,
            currency="AFN", advance_date=date(2026, 1, 1), payment_method="cash", reason="Advance",
            idempotency_key=uuid4())
        self.adjustment("recovery", "1000", advance=advance, profile=self.fixed)
        january = self.finalize(self.generate(profile=self.fixed))
        self.assertEqual(january.net_payable, D("9000.00"))
        self.assertEqual(service.advance_balances(advance)["outstanding"], D("2000.00"))
        self.adjustment("recovery", "2000", month=2, advance=advance, profile=self.fixed)
        self.finalize(self.generate(month=2, profile=self.fixed))
        self.assertEqual(service.advance_balances(advance)["outstanding"], D("0.00"))
        self.assertEqual(service.advance_balances(advance)["status"], "recovered")
        self.assertEqual(Expenses.objects.count(), 1)

    def test_advance_recovery_reservations_prevent_double_recovery(self):
        advance = service.issue_advance(actor=self.actor, profile=self.fixed, amount_paid=1000,
            advance_date=date(2026, 1, 1), payment_method="cash", reason="Advance", idempotency_key=uuid4())
        self.adjustment("recovery", "800", advance=advance, profile=self.fixed)
        with self.assertRaises(ValidationError):
            self.adjustment("recovery", "300", month=2, advance=advance, profile=self.fixed)

    def test_recovery_cannot_exceed_available_salary(self):
        advance = service.issue_advance(actor=self.actor, profile=self.profile, amount_paid=1000,
            advance_date=date(2026, 1, 1), payment_method="cash", reason="Advance", idempotency_key=uuid4())
        self.adjustment("recovery", "1000", advance=advance)
        with self.assertRaises(ValidationError):
            self.generate()

    def test_partial_salary_payments_and_expense_reuse(self):
        record = self.finalize(self.generate(profile=self.fixed))
        key = uuid4()
        kwargs = dict(actor=self.actor, record=record, amount_paid=6000, payment_date=date(2026, 1, 31),
                      payment_method="bank", idempotency_key=key)
        payment = service.record_salary_payment(**kwargs)
        self.assertEqual(service.record_salary_payment(**kwargs).pk, payment.pk)
        record.refresh_from_db()
        self.assertEqual(record.status, "partially_paid")
        service.record_salary_payment(actor=self.actor, record=record, amount_paid=4000,
            payment_date=date(2026, 2, 2), payment_method="cash", idempotency_key=uuid4())
        record.refresh_from_db()
        self.assertEqual(record.status, "paid")
        self.assertEqual(Expenses.objects.aggregate(total=Sum("amount"))["total"], D("10000.00"))

    def test_overpayment_and_draft_payment_are_rejected(self):
        record = self.generate(profile=self.fixed)
        kwargs = dict(actor=self.actor, record=record, amount_paid=11000, payment_date=date(2026, 1, 31),
                      payment_method="cash", idempotency_key=uuid4())
        with self.assertRaises(ValidationError):
            service.record_salary_payment(**kwargs)
        self.finalize(record)
        with self.assertRaises(ValidationError):
            service.record_salary_payment(**kwargs)

    def test_generation_is_idempotent_and_does_not_recalculate(self):
        record = self.generate()
        self.collect()
        created, existing = service.generate_payroll(actor=self.actor, month=1, year=2026,
            period_calendar="gregorian", profile_ids=[self.profile.pk])
        self.assertEqual(created, [])
        self.assertEqual(existing[0].pk, record.pk)
        record.refresh_from_db()
        self.assertEqual(record.net_payable, D("0.00"))
        updated = service.recalculate_payroll(actor=self.actor, record=record, reason="Include newly collected tuition")
        self.assertEqual(updated.net_payable, D("400.00"))
        self.assertEqual(updated.revision, 2)

    def test_approval_detects_new_collection_since_generation(self):
        record = self.generate()
        service.transition_payroll(actor=self.actor, record=record, action="submit")
        self.collect()
        with self.assertRaises(ValidationError):
            service.transition_payroll(actor=self.actor, record=record, action="approve")

    def test_stale_additional_payment_cannot_include_unreviewed_receipts(self):
        record = self.paid_percentage_payroll()
        self.collect(day=date(2026, 1, 20))
        payload = self.additional_payment_payload(record)
        self.collect(day=date(2026, 1, 25))
        response = self.client.post(f"/api/v1/payroll/{record.pk}/pay/", payload, format="json")
        self.assertEqual(response.status_code, 400, response.data)
        record.refresh_from_db()
        self.assertEqual(record.net_payable, D("400.00"))
        self.assertEqual(record.revision, 1)
        self.assertEqual(record.contributions.count(), 1)
        self.assertEqual(record.payments.count(), 1)
        self.assertEqual(service.additional_collection_earnings(record)["amount"], "800.00")

    def test_invalid_additional_payment_rolls_back_earnings_approval(self):
        record = self.paid_percentage_payroll()
        self.collect(day=date(2026, 1, 20))
        events = record.audit_events.count()
        for overrides in ({"amount_paid": "401.00"}, {"payment_date": "2026-01-19"}, {"payment_date": "2027-01-01"}):
            with self.subTest(overrides=overrides):
                response = self.client.post(f"/api/v1/payroll/{record.pk}/pay/",
                    self.additional_payment_payload(record, **overrides), format="json")
                self.assertEqual(response.status_code, 400, response.data)
                record.refresh_from_db()
                self.assertEqual(record.net_payable, D("400.00"))
                self.assertEqual(record.revision, 1)
                self.assertEqual(record.payments.count(), 1)
                self.assertEqual(record.contributions.count(), 1)
                self.assertEqual(record.audit_events.count(), events)
                self.assertEqual(Expenses.objects.count(), 1)

    def test_additional_payment_requires_permission_to_approve_new_earnings(self):
        record = self.paid_percentage_payroll()
        self.collect(day=date(2026, 1, 20))
        payload = self.additional_payment_payload(record)
        with patch("app.services.payroll_common.can", side_effect=lambda actor, code: code != "payroll.approve"):
            response = self.client.post(f"/api/v1/payroll/{record.pk}/pay/", payload, format="json")
        self.assertEqual(response.status_code, 403, response.data)
        record.refresh_from_db()
        self.assertEqual(record.net_payable, D("400.00"))
        self.assertEqual(record.payments.count(), 1)

    def test_new_earnings_can_be_approved_separately_before_cashier_pays(self):
        record = self.paid_percentage_payroll()
        self.collect(day=date(2026, 1, 20))
        earnings = service.additional_collection_earnings(record)
        with patch("app.services.payroll_common.can", side_effect=lambda actor, code: code != "payroll.pay"):
            response = self.client.post(f"/api/v1/payroll/{record.pk}/include-collections/",
                {"expected_fingerprint": earnings["fingerprint"]}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        record.refresh_from_db()
        self.assertEqual(record.status, "partially_paid")
        self.assertEqual(record.net_payable, D("800.00"))
        self.assertEqual(record.payments.count(), 1)
        self.assertEqual(Expenses.objects.count(), 1)
        with patch("app.services.payroll_common.can", side_effect=lambda actor, code: code != "payroll.approve"):
            response = self.client.post(f"/api/v1/payroll/{record.pk}/pay/", {
                "amount_paid": "400", "payment_date": "2026-01-31",
                "payment_method": "cash", "idempotency_key": str(uuid4()),
            }, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        record.refresh_from_db()
        self.assertEqual(record.status, "paid")

    def test_new_collection_earnings_cannot_be_paid_again_through_an_existing_correction(self):
        record = self.paid_percentage_payroll()
        self.collect(day=date(2026, 1, 20))
        service.create_correction(actor=self.actor, record=record, adjustment_date=date(2026, 2, 1),
                                  reason="Already scheduled in the next payroll")
        earnings = service.additional_collection_earnings(record)
        self.assertIsNotNone(earnings["error"])
        response = self.client.post(f"/api/v1/payroll/{record.pk}/pay/",
            self.additional_payment_payload(record, amount_paid="400"), format="json")
        self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(record.payments.count(), 1)

    def test_approved_and_paid_records_cannot_be_recalculated(self):
        record = self.finalize(self.generate(profile=self.fixed))
        for status in ("approved", "paid"):
            if status == "paid":
                service.record_salary_payment(actor=self.actor, record=record, amount_paid=10000,
                    payment_date=date(2026, 1, 31), payment_method="cash", idempotency_key=uuid4())
            with self.assertRaises(ValidationError):
                service.recalculate_payroll(actor=self.actor, record=record, reason="Disallowed")
        record.refresh_from_db()
        record.net_payable = 1
        with self.assertRaises(ModelValidationError):
            record.save()

    def paid_percentage_payroll(self):
        self.collect()
        record = self.finalize(self.generate())
        service.record_salary_payment(actor=self.actor, record=record, amount_paid=record.net_payable,
            payment_date=date(2026, 1, 16), payment_method="cash", idempotency_key=uuid4())
        record.refresh_from_db()
        return record

    def additional_payment_payload(self, record, **overrides):
        earnings = service.additional_collection_earnings(record)
        return {"amount_paid": earnings["payable_amount"], "payment_date": "2026-01-31",
                "payment_method": "cash", "idempotency_key": str(uuid4()),
                "include_new_collections": True, "expected_fingerprint": earnings["fingerprint"], **overrides}

    def test_new_collections_are_visible_without_changing_paid_payroll(self):
        record = self.paid_percentage_payroll()
        snapshot = record.calculation_snapshot
        self.collect(day=date(2026, 1, 20))
        response = self.client.get(f"/api/v1/payroll/{record.pk}/")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["additional_earnings"]["amount"], "400.00")
        self.assertEqual(response.data["additional_earnings"]["payable_amount"], "400.00")
        self.assertEqual(response.data["additional_earnings"]["receipt_count"], 1)
        rows = self.client.get("/api/v1/payroll/").data["results"]
        self.assertEqual(rows[0]["additional_earnings"]["amount"], "400.00")
        preview = self.client.post("/api/v1/payroll/preview/", {
            "profile": self.profile.pk, "month": 1, "year": 2026, "period_calendar": "gregorian",
        }, format="json")
        self.assertEqual(preview.status_code, 200, preview.data)
        self.assertEqual(preview.data["payroll"]["paid_amount"], "400.00")
        self.assertEqual(preview.data["payroll"]["additional_earnings"]["amount"], "400.00")
        record.refresh_from_db()
        self.assertEqual(record.calculation_snapshot, snapshot)
        self.assertEqual(record.net_payable, D("400.00"))
        self.assertEqual(record.status, "paid")

    def test_additional_payment_preserves_prior_payments_and_contributions(self):
        record = self.paid_percentage_payroll()
        previous_snapshot = record.calculation_snapshot
        contribution = record.contributions.get()
        original_payment = record.payments.get()
        self.collect(day=date(2026, 1, 20))
        response = self.client.post(f"/api/v1/payroll/{record.pk}/pay/",
                                   self.additional_payment_payload(record), format="json")
        self.assertEqual(response.status_code, 201, response.data)
        record.refresh_from_db()
        self.assertEqual(record.net_payable, D("800.00"))
        self.assertEqual(record.status, "paid")
        self.assertEqual(record.revision, 2)
        self.assertEqual(record.payments.aggregate(total=Sum("amount"))["total"], D("800.00"))
        self.assertEqual(record.contributions.count(), 2)
        contribution.refresh_from_db()
        original_payment.refresh_from_db()
        self.assertEqual(contribution.earnings, D("400.00"))
        self.assertEqual(original_payment.amount, D("400.00"))
        event = record.audit_events.get(action="additional_earnings_approved")
        self.assertEqual(event.data["previous_snapshot"], previous_snapshot)
        self.assertEqual(record.calculation_snapshot["contributions"][0], previous_snapshot["contributions"][0])
        self.assertEqual(Expenses.objects.aggregate(total=Sum("amount"))["total"], D("800.00"))
        self.assertEqual(service.additional_collection_earnings(record)["amount"], "0.00")
        report = payroll_report(actor=self.actor, params={"month": "1", "year": "2026", "period_calendar": "gregorian"})
        self.assertEqual(report["summary"][0]["net"], "800.00")
        self.assertEqual(report["summary"][0]["paid"], "800.00")
        self.assertEqual(report["class_earnings"][0]["earnings"], "800.00")
        self.assertContains(self.client.get(f"/api/v1/payroll/{record.pk}/receipt/"), "800.00")

    def test_additional_payment_retries_never_pay_a_receipt_twice(self):
        record = self.paid_percentage_payroll()
        self.collect(day=date(2026, 1, 20))
        payload = self.additional_payment_payload(record)
        first = self.client.post(f"/api/v1/payroll/{record.pk}/pay/", payload, format="json")
        self.assertEqual(first.status_code, 201, first.data)
        self.collect(day=date(2026, 1, 25))
        repeated = self.client.post(f"/api/v1/payroll/{record.pk}/pay/", payload, format="json")
        self.assertEqual(repeated.status_code, 201, repeated.data)
        self.assertEqual(repeated.data["id"], first.data["id"])
        record.refresh_from_db()
        self.assertEqual(record.payments.count(), 2)
        self.assertEqual(record.net_payable, D("800.00"))
        self.assertEqual(service.additional_collection_earnings(record)["amount"], "400.00")
        conflict = self.client.post(f"/api/v1/payroll/{record.pk}/pay/",
            {**payload, "amount_paid": "100"}, format="json")
        self.assertEqual(conflict.status_code, 400, conflict.data)
        stale = self.client.post(f"/api/v1/payroll/{record.pk}/pay/",
            {**payload, "idempotency_key": str(uuid4())}, format="json")
        self.assertEqual(stale.status_code, 400, stale.data)
        self.assertEqual(record.payments.count(), 2)

    def test_multiple_additional_payments_in_one_period_keep_a_running_balance(self):
        record = self.paid_percentage_payroll()
        for day in (20, 25):
            self.collect(day=date(2026, 1, day))
            response = self.client.post(f"/api/v1/payroll/{record.pk}/pay/",
                                       self.additional_payment_payload(record), format="json")
            self.assertEqual(response.status_code, 201, response.data)
            record.refresh_from_db()
        self.assertEqual(record.net_payable, D("1200.00"))
        self.assertEqual(record.payments.aggregate(total=Sum("amount"))["total"], D("1200.00"))
        self.assertEqual(record.contributions.count(), 3)
        self.assertEqual(record.revision, 3)

    def test_additional_earnings_allow_partial_payment_then_normal_balance_payment(self):
        record = self.paid_percentage_payroll()
        self.collect(day=date(2026, 1, 20))
        response = self.client.post(f"/api/v1/payroll/{record.pk}/pay/",
            self.additional_payment_payload(record, amount_paid="100.00"), format="json")
        self.assertEqual(response.status_code, 201, response.data)
        record.refresh_from_db()
        self.assertEqual(record.status, "partially_paid")
        self.assertEqual(record.net_payable, D("800.00"))
        self.assertEqual(record.payments.aggregate(total=Sum("amount"))["total"], D("500.00"))
        response = self.client.post(f"/api/v1/payroll/{record.pk}/pay/", {
            "amount_paid": "300.00", "payment_date": "2026-01-31",
            "payment_method": "cash", "idempotency_key": str(uuid4()),
        }, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        record.refresh_from_db()
        self.assertEqual(record.status, "paid")
        self.assertEqual(record.contributions.count(), 2)

    def test_late_collection_correction_is_explicit_and_approved_separately(self):
        record = self.finalize(self.generate())
        self.collect()
        self.assertEqual(service.reconciliation(record)["unadjusted_difference"], D("400.00"))
        correction = service.create_correction(actor=self.actor, record=record, adjustment_date=date(2026, 2, 1),
                                               reason="Late entry of January cash receipt")
        self.assertEqual(correction.status, "pending")
        self.assertEqual(service.reconciliation(record)["unadjusted_difference"], D("0.00"))
        with self.assertRaises(ValidationError):
            service.create_correction(actor=self.actor, record=record, adjustment_date=date(2026, 2, 1), reason="Duplicate")
        service.transition_adjustment(actor=self.actor, adjustment=correction, action="approve")
        self.assertEqual(self.generate(month=2).net_payable, D("400.00"))
        record.refresh_from_db()
        self.assertEqual(record.net_payable, D("0.00"))

    def test_cancel_retains_audit_and_payments_prevent_cancellation(self):
        record = self.generate()
        service.transition_payroll(actor=self.actor, record=record, action="cancel", reason="Generated for wrong employees")
        record.refresh_from_db()
        self.assertEqual(record.status, "cancelled")
        self.assertTrue(record.audit_events.filter(action="cancel").exists())
        fixed = self.finalize(self.generate(profile=self.fixed))
        service.record_salary_payment(actor=self.actor, record=fixed, amount_paid=1000,
            payment_date=date(2026, 1, 31), payment_method="cash", idempotency_key=uuid4())
        with self.assertRaises(ValidationError):
            service.transition_payroll(actor=self.actor, record=fixed, action="cancel", reason="Not allowed")

    def test_permanent_sources_and_delete_protection(self):
        payment = self.collect()
        for item in (payment, payment.tuition_allocation):
            with self.assertRaises(ModelValidationError):
                item.save()
            with self.assertRaises((ModelValidationError, ProtectedError)), transaction.atomic():
                item.delete()
        with self.assertRaises(ProtectedError):
            self.teacher.delete()

    def test_historical_class_departure_does_not_erase_past_earnings(self):
        share = self.profile.class_agreements.get(batch=self.classes[0])
        service.close_agreement(actor=self.actor, agreement=share, effective_to=date(2026, 1, 31), reason="Teacher left class")
        self.classes[0].teachers.remove(self.teacher)
        self.collect()
        self.collect(day=date(2026, 2, 5))
        self.assertEqual(self.generate().net_payable, D("400.00"))
        self.assertEqual(self.generate(month=2).net_payable, D("0.00"))

    def test_currency_mismatch_is_never_silently_converted(self):
        self.collect(self.invoice(currency="USD"))
        with self.assertRaises(ValidationError):
            self.generate()

    def test_shamsi_period_uses_collection_date_boundaries(self):
        day = date(2026, 2, 5)
        self.collect(day=day)
        year, month, _ = to_shamsi(day)
        record = self.generate(month=month, year=year, calendar="shamsi")
        self.assertLessEqual(record.period_start, day)
        self.assertGreaterEqual(record.period_end, day)
        self.assertEqual(record.net_payable, D("400.00"))
        with self.assertRaises(ValidationError):
            self.generate(month=2)

    def test_reports_preserve_finalized_snapshots(self):
        payment = self.collect()
        record = self.finalize(self.generate())
        self.refund(payment, "1000")
        report = payroll_report(actor=self.actor, params={"month": "1", "year": "2026", "period_calendar": "gregorian"})
        self.assertEqual(report["summary"][0]["net"], "400.00")
        self.assertEqual(report["class_earnings"][0]["eligible_revenue"], "1000.00")
        record.refresh_from_db()
        self.assertEqual(record.net_payable, D("400.00"))

    def test_api_tenant_isolation_and_permissions(self):
        record = self.generate()
        foreign = Tenant.objects.create(name="Other institution")
        seed_permissions_and_roles(foreign)
        stranger = User.objects.create(username="other-payroll-admin", tenant=foreign,
            role=Role.objects.get(tenant=foreign, slug="admin"))
        self.client.force_authenticate(stranger)
        self.assertEqual(self.client.get(f"/api/v1/payroll/{record.pk}/").status_code, 404)
        self.assertEqual(self.client.post("/api/v1/payroll/generate/",
            {"month": 1, "year": 2026, "period_calendar": "gregorian", "profile_ids": [self.profile.pk]}, format="json").status_code, 400)
        with self.assertRaises(PermissionDenied):
            service.recalculate_payroll(actor=stranger, record=record, reason="Cross tenant")
        self.client.force_authenticate(self.teacher.user)
        self.assertEqual(self.client.get("/api/v1/payroll/").status_code, 403)
        self.assertEqual(self.client.get("/api/v1/salary-profiles/").status_code, 403)

    def test_api_workflow_and_printable_receipt(self):
        response = self.client.post("/api/v1/payroll/generate/",
            {"month": 1, "year": 2026, "period_calendar": "gregorian", "profile_ids": [self.fixed.pk]}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        pk = response.data["created"][0]["id"]
        self.assertEqual(self.client.post(f"/api/v1/payroll/{pk}/submit/").status_code, 200)
        self.assertEqual(self.client.post(f"/api/v1/payroll/{pk}/approve/").status_code, 200)
        payment = self.client.post(f"/api/v1/payroll/{pk}/pay/", {
            "amount_paid": "5000", "payment_date": "2026-01-31", "payment_method": "cash", "idempotency_key": str(uuid4()),
        }, format="json")
        self.assertEqual(payment.status_code, 201, payment.data)
        detail = self.client.get(f"/api/v1/payroll/{pk}/")
        self.assertEqual(detail.data["outstanding_amount"], "5000.00")
        receipt = self.client.get(f"/api/v1/payroll/{pk}/receipt/")
        self.assertEqual(receipt.status_code, 200)
        self.assertContains(receipt, "Bilal")
        self.assertContains(receipt, "Print / Save as PDF")
        report = self.client.get("/api/v1/payroll-reports/?month=1&year=2026&period_calendar=gregorian&export=csv")
        self.assertEqual(report.status_code, 200)
        self.assertIn("text/csv", report["Content-Type"])

    def test_api_collection_and_adjustment_serialization(self):
        payment = self.collect()
        response = self.client.get("/api/v1/payroll-collections/")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["results"][0]["allocation"]["collection_date"], "2026-01-15")
        response = self.client.post(f"/api/v1/payments/{payment.pk}/reverse/", {
            "kind": "reversal", "amount_paid": "1000", "tuition_amount": "1000", "adjustment_date": "2026-02-01",
            "idempotency_key": str(uuid4()), "reason": "Bank reversed transaction",
        }, format="json")
        self.assertEqual(response.status_code, 201, response.data)

    def test_database_percentage_and_employee_constraints(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            SalaryProfile.objects.create(tenant=self.tenant, created_by=self.actor)
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.profile.class_agreements.model.objects.create(
                tenant=self.tenant, created_by=self.actor, profile=self.profile, batch=self.classes[0],
                percentage=101, effective_from=date(2027, 1, 1), reason="Invalid")

    def test_existing_payment_api_preserves_explicit_collection_date(self):
        invoice = self.invoice()
        response = self.client.post("/api/v1/payments/", {
            "invoice": invoice.pk, "amount_paid": "500.00", "payment_method": "cash",
            "payment_date": "2026-02-05", "idempotency_key": str(uuid4()),
        }, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        payment = Payment.objects.get(pk=response.data["id"])
        self.assertEqual(payment.payment_date, date(2026, 2, 5))
        self.assertEqual(payment.tuition_allocation.collection_date, date(2026, 2, 5))
        self.assertEqual(self.generate().net_payable, D("0.00"))
        self.assertEqual(self.generate(month=2).net_payable, D("200.00"))

    def test_refund_cash_reports_follow_adjustment_date(self):
        from .services.payroll_collections import collection_cash_total
        payment = self.collect()
        self.refund(payment, "500")
        self.assertEqual(collection_cash_total(tenant=self.tenant, start=date(2026, 1, 1), end=date(2026, 1, 31)), D("1000.00"))
        self.assertEqual(collection_cash_total(tenant=self.tenant, start=date(2026, 2, 1), end=date(2026, 2, 28)), D("-500.00"))
        response = self.client.get("/api/v1/reports/revenue/?start_date=2026-02-01&end_date=2026-02-28")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["summary"]["total_revenue"], D("-500.00"))
        self.assertEqual(response.data["results"][0]["transaction_type"], "refund")

    def test_additional_earnings_use_actual_partial_discounted_collections(self):
        record = self.paid_percentage_payroll()
        self.collect(self.invoice(discount="200"), cash="400", day=date(2026, 1, 20))
        earnings = service.additional_collection_earnings(record)
        self.assertEqual(earnings["amount"], "160.00")
        response = self.client.post(f"/api/v1/payroll/{record.pk}/pay/",
                                   self.additional_payment_payload(record), format="json")
        self.assertEqual(response.status_code, 201, response.data)
        record.refresh_from_db()
        self.assertEqual(record.net_payable, D("560.00"))

    def test_additional_earnings_deduct_new_refunds_before_payment(self):
        record = self.paid_percentage_payroll()
        payment = self.collect(day=date(2026, 1, 20))
        self.refund(payment, "500", day=date(2026, 1, 25))
        earnings = service.additional_collection_earnings(record)
        self.assertEqual(earnings["amount"], "200.00")
        self.assertEqual(len(earnings["rows"]), 2)
        response = self.client.post(f"/api/v1/payroll/{record.pk}/pay/",
                                   self.additional_payment_payload(record), format="json")
        self.assertEqual(response.status_code, 201, response.data)
        record.refresh_from_db()
        self.assertEqual(record.net_payable, D("600.00"))
        self.assertEqual(record.payments.aggregate(total=Sum("amount"))["total"], D("600.00"))
        self.assertEqual(record.contributions.count(), 3)

    def test_fully_refunded_new_collection_does_not_create_additional_payable(self):
        record = self.paid_percentage_payroll()
        payment = self.collect(day=date(2026, 1, 20))
        self.refund(payment, "1000", day=date(2026, 1, 25))
        self.assertEqual(service.additional_collection_earnings(record)["amount"], "0.00")
        response = self.client.post(f"/api/v1/payroll/{record.pk}/pay/",
            self.additional_payment_payload(record, amount_paid="1", expected_fingerprint="0" * 64), format="json")
        self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(record.payments.count(), 1)

    def test_new_earnings_follow_collection_month_instead_of_reopening_a_previous_month(self):
        record = self.paid_percentage_payroll()
        self.collect(day=date(2026, 2, 5))
        self.assertEqual(service.additional_collection_earnings(record)["amount"], "0.00")
        february = self.generate(month=2)
        self.assertEqual(february.net_payable, D("400.00"))
        record.refresh_from_db()
        self.assertEqual(record.net_payable, D("400.00"))

    def test_zero_paid_percentage_payroll_can_receive_new_collection_earnings(self):
        record = self.finalize(self.generate())
        self.assertEqual(record.status, "paid")
        self.assertEqual(record.net_payable, D("0.00"))
        self.collect(day=date(2026, 1, 20))
        response = self.client.post(f"/api/v1/payroll/{record.pk}/pay/",
                                   self.additional_payment_payload(record), format="json")
        self.assertEqual(response.status_code, 201, response.data)
        record.refresh_from_db()
        self.assertEqual(record.net_payable, D("400.00"))
        self.assertEqual(record.status, "paid")
        self.assertEqual(record.payments.count(), 1)

    def test_collection_currency_problem_is_reported_without_breaking_payroll_details(self):
        record = self.paid_percentage_payroll()
        self.collect(self.invoice(currency="USD"), day=date(2026, 1, 20))
        response = self.client.get(f"/api/v1/payroll/{record.pk}/")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertIsNotNone(response.data["additional_earnings"]["error"])
        self.assertEqual(response.data["additional_earnings"]["amount"], "0.00")
        record.refresh_from_db()
        self.assertEqual(record.net_payable, D("400.00"))

    def test_additional_earnings_endpoint_cannot_access_another_tenant(self):
        record = self.paid_percentage_payroll()
        self.collect(day=date(2026, 1, 20))
        earnings = service.additional_collection_earnings(record)
        foreign = Tenant.objects.create(name="Unrelated collection center")
        seed_permissions_and_roles(foreign)
        stranger = User.objects.create(username="foreign-earnings-admin", tenant=foreign,
            role=Role.objects.get(tenant=foreign, slug="admin"))
        self.client.force_authenticate(stranger)
        response = self.client.post(f"/api/v1/payroll/{record.pk}/include-collections/",
            {"expected_fingerprint": earnings["fingerprint"]}, format="json")
        self.assertEqual(response.status_code, 404)
        self.assertEqual(record.payments.count(), 1)

    def test_overview_and_report_datasets_use_same_snapshots(self):
        self.collect()
        record = self.generate()
        overview = self.client.get("/api/v1/payroll/overview/?month=1&year=2026&period_calendar=gregorian")
        report = self.client.get("/api/v1/payroll-reports/?month=1&year=2026&period_calendar=gregorian")
        self.assertEqual(overview.status_code, 200, overview.data)
        self.assertEqual(report.status_code, 200, report.data)
        self.assertEqual(overview.data["summary"], report.data["summary"])
        self.assertEqual(report.data["percentage_salaries"][0]["net"], "400.00")
        self.assertEqual(report.data["outstanding"][0]["id"], record.pk)

    def test_unallocated_receipts_can_be_listed_for_review(self):
        self.collect(self.invoice(other="200"), "1200")
        response = self.client.get("/api/v1/payroll-collections/?unallocated=true")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["count"], 1)
        self.assertEqual(response.data["results"][0]["suggested_currency"], "AFN")

    def test_only_salary_approval_permission_can_approve(self):
        record = self.generate()
        service.transition_payroll(actor=self.actor, record=record, action="submit")
        reviewer = Role.objects.create(tenant=self.tenant, name="Payroll reviewer", slug="payroll-reviewer")
        reviewer.permissions.add(*self.role.permissions.filter(code__in=["payroll.view", "payroll.review"]))
        user = User.objects.create(username="payroll-review-only", tenant=self.tenant, role=reviewer)
        self.client.force_authenticate(user)
        response = self.client.post(f"/api/v1/payroll/{record.pk}/approve/", {})
        self.assertEqual(response.status_code, 403)
        with self.assertRaises(PermissionDenied):
            service.transition_payroll(actor=user, record=record, action="approve")

    def test_salary_cash_expenses_cannot_be_edited_or_archived(self):
        record = self.finalize(self.generate(profile=self.fixed))
        payment = service.record_salary_payment(actor=self.actor, record=record, amount_paid=1000,
            payment_date=date(2026, 1, 31), payment_method="cash", idempotency_key=uuid4())
        expense = payment.expense
        expense.amount = D("50")
        with self.assertRaises(ModelValidationError):
            expense.save()
        response = self.client.patch(f"/api/expenses/{expense.pk}/", {"title": "Changed", "amount": "50"}, format="json")
        self.assertEqual(response.status_code, 400, response.data)

    def test_approved_adjustment_and_advance_history_are_permanent(self):
        bonus = self.adjustment("bonus", "100")
        record = self.finalize(self.generate())
        with self.assertRaises(ValidationError):
            service.transition_adjustment(actor=self.actor, adjustment=bonus, action="cancel", reason="Cannot alter finalized salary")
        self.assertEqual(record.net_payable, D("100.00"))

    def test_payment_request_reuse_with_different_details_is_rejected(self):
        record = self.finalize(self.generate(profile=self.fixed))
        key = uuid4()
        service.record_salary_payment(actor=self.actor, record=record, amount_paid=1000,
            payment_date=date(2026, 1, 31), payment_method="cash", idempotency_key=key)
        with self.assertRaises(ValidationError):
            service.record_salary_payment(actor=self.actor, record=record, amount_paid=2000,
                payment_date=date(2026, 1, 31), payment_method="cash", idempotency_key=key)

    def test_future_collections_and_refunds_are_rejected(self):
        with self.assertRaises(ValueError):
            self.collect(day=date(2027, 1, 1))
        payment = self.collect()
        with self.assertRaises(ValidationError):
            self.refund(payment, "100", day=date(2025, 12, 31))
        with self.assertRaises(ValidationError):
            self.refund(payment, "100", day=date(2027, 1, 1))

    def test_source_changes_require_pending_correction_to_be_recreated(self):
        record = self.finalize(self.generate())
        self.collect()
        correction = service.create_correction(actor=self.actor, record=record, adjustment_date=date(2026, 2, 1),
                                               reason="Late January collection")
        self.collect()
        with self.assertRaises(ValidationError):
            service.transition_adjustment(actor=self.actor, adjustment=correction, action="approve")
        service.transition_adjustment(actor=self.actor, adjustment=correction, action="cancel", reason="Source receipts changed")
        revised = service.create_correction(actor=self.actor, record=record, adjustment_date=date(2026, 2, 1),
                                           reason="Reconciled late January collections")
        self.assertEqual(revised.amount, D("800.00"))
        service.transition_adjustment(actor=self.actor, adjustment=revised, action="approve")
        self.assertEqual(self.generate(month=2).net_payable, D("800.00"))

    def test_collection_currency_is_preserved_after_billing_profile_changes(self):
        payment = self.collect()
        self.assertEqual(payment.currency, "AFN")
        billing = payment.enrollment.billing_profile
        billing.currency = "USD"
        billing.save(update_fields=["currency"])
        self.assertEqual(self.generate().net_payable, D("400.00"))
        self.assertEqual(payment.tuition_allocation.currency, "AFN")

    def test_legacy_currency_requires_explicit_review_not_current_profile_guess(self):
        invoice = self.invoice(currency="USD")
        payment = Payment.objects.create(tenant=self.tenant, created_by=self.actor, invoice=invoice,
            payment_date=date(2026, 1, 15), amount=1000, amount_paid=1000, payment_method="cash",
            receipt_number="LEGACY-CURRENCY", received_by=self.actor)
        allocation = allocate_collection(actor=self.actor, payment=payment, tuition_amount=1000,
            currency="AFN", reason="Reviewed original AFN receipt, before the student's billing currency changed")
        self.assertEqual(allocation.currency, "AFN")

    def test_refund_does_not_recover_earnings_from_cancelled_payroll(self):
        payment = self.collect()
        record = self.generate()
        service.transition_payroll(actor=self.actor, record=record, action="cancel", reason="Payroll explicitly voided")
        self.refund(payment, "1000")
        february = self.generate(month=2)
        self.assertEqual(february.net_payable, D("0.00"))
        self.assertEqual(february.calculation_snapshot["excluded_refund_adjustments"][0]["source_payroll_id"], record.pk)

    def test_cancellation_cannot_orphan_a_finalized_refund_recovery(self):
        payment = self.collect()
        january = self.finalize(self.generate())
        self.refund(payment, "1000")
        self.finalize(self.generate(month=2))
        with self.assertRaises(ValidationError):
            service.transition_payroll(actor=self.actor, record=january, action="cancel", reason="Cannot orphan recovery")

    def test_staff_deletion_returns_validation_for_permanent_salary_history(self):
        response = self.client.delete(f"/api/staff/{self.staff.pk}/")
        self.assertEqual(response.status_code, 400, response.data)
        self.assertTrue(Staff.objects.filter(pk=self.staff.pk).exists())

    def test_legacy_invoice_missing_tuition_split_requires_explicit_review(self):
        invoice = self.invoice()
        invoice.monthly_fee = 0
        invoice.save(update_fields=["monthly_fee"])
        payment = self.collect(invoice)
        with self.assertRaises(ValidationError):
            allocate_collection(actor=self.actor, payment=payment, tuition_amount=1000, currency="AFN",
                                reason="Review required")
        allocation = allocate_collection(actor=self.actor, payment=payment, tuition_amount=1000, currency="AFN",
            reason="Original paper receipt verified as tuition; legacy invoice split missing", legacy_tuition_override=True)
        self.assertTrue(allocation.source_snapshot["legacy_tuition_override"])
        self.assertEqual(self.generate().net_payable, D("400.00"))

    def test_fractional_salary_and_bonus_remain_exact_under_database_constraints(self):
        self.collect(self.invoice(tuition="0.50"), "0.50")
        self.adjustment("bonus", "0.10")
        record = self.generate()
        self.assertEqual(record.percentage_amount, D("0.20"))
        self.assertEqual(record.net_payable, D("0.30"))
        with self.assertRaises(IntegrityError), transaction.atomic():
            PayrollRecord.objects.filter(pk=record.pk).update(net_payable=D("0.31"))
