"""Payroll records link the existing people, billing and expense models.

Money is calculated in services. These models contain persistence constraints only.
"""
import uuid

from django.db import models
from django.db.models import Q, F
from django.db.models.functions import Round
from django.utils import timezone


class PayrollOwned(models.Model):
    tenant = models.ForeignKey("Tenant", on_delete=models.PROTECT, related_name="%(class)s_records")
    created_by = models.ForeignKey("User", on_delete=models.PROTECT, related_name="created_%(class)s_records")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        abstract = True


class SalaryProfile(PayrollOwned):
    teacher = models.OneToOneField("Teachers", on_delete=models.PROTECT, null=True, blank=True, related_name="salary_profile")
    staff = models.OneToOneField("Staff", on_delete=models.PROTECT, null=True, blank=True, related_name="salary_profile")
    is_active = models.BooleanField(default=True)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=(Q(teacher__isnull=False, staff__isnull=True) | Q(teacher__isnull=True, staff__isnull=False)), name="salary_profile_one_employee"),
        ]

    @property
    def employee_name(self):
        return self.teacher.full_name if self.teacher_id else self.staff.name

    @property
    def category(self):
        return "teacher" if self.teacher_id else "staff"

    @property
    def position(self):
        return self.teacher.subject if self.teacher_id else self.staff.role

    @property
    def department(self):
        return (self.teacher.department or "") if self.teacher_id else ""


class SalaryAgreement(PayrollOwned):
    class Type(models.TextChoices):
        FIXED = "fixed", "Fixed monthly"
        PERCENTAGE = "percentage", "Percentage of collections"

    profile = models.ForeignKey(SalaryProfile, on_delete=models.PROTECT, related_name="agreements")
    salary_type = models.CharField(max_length=20, choices=Type.choices)
    fixed_amount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    currency = models.CharField(max_length=3, default="AFN")
    effective_from = models.DateField()
    effective_to = models.DateField(null=True, blank=True)
    reason = models.CharField(max_length=500)

    class Meta:
        ordering = ["-effective_from", "-id"]
        indexes = [models.Index(fields=["tenant", "profile", "effective_from"])]
        constraints = [
            models.UniqueConstraint(fields=["profile", "effective_from"], name="salary_agreement_start_unique"),
            models.CheckConstraint(condition=Q(effective_to__isnull=True) | Q(effective_to__gte=F("effective_from")), name="salary_agreement_dates"),
            models.CheckConstraint(condition=Q(fixed_amount__gte=0), name="salary_fixed_nonnegative"),
            models.CheckConstraint(condition=Q(salary_type="fixed") | Q(salary_type="percentage", fixed_amount=0), name="salary_agreement_type_valid"),
        ]


class TeacherClassSalaryAgreement(PayrollOwned):
    profile = models.ForeignKey(SalaryProfile, on_delete=models.PROTECT, related_name="class_agreements")
    batch = models.ForeignKey("Classes", on_delete=models.PROTECT, related_name="salary_agreements")
    percentage = models.DecimalField(max_digits=5, decimal_places=2)
    effective_from = models.DateField()
    effective_to = models.DateField(null=True, blank=True)
    reason = models.CharField(max_length=500)

    class Meta:
        ordering = ["batch__name", "-effective_from"]
        indexes = [models.Index(fields=["tenant", "batch", "effective_from"])]
        constraints = [
            models.UniqueConstraint(fields=["profile", "batch", "effective_from"], name="salary_class_start_unique"),
            models.CheckConstraint(condition=Q(percentage__gte=0, percentage__lte=100), name="salary_class_percentage_range"),
            models.CheckConstraint(condition=Q(effective_to__isnull=True) | Q(effective_to__gte=F("effective_from")), name="salary_class_dates"),
        ]


class TuitionPaymentAllocation(PayrollOwned):
    """An immutable classification of an existing receipt, never another payment."""
    payment = models.OneToOneField("Payment", on_delete=models.PROTECT, related_name="tuition_allocation")
    enrollment = models.ForeignKey("Enrollment", on_delete=models.PROTECT, related_name="tuition_allocations")
    batch = models.ForeignKey("Classes", on_delete=models.PROTECT, related_name="tuition_allocations")
    collection_date = models.DateField()
    tuition_amount = models.DecimalField(max_digits=12, decimal_places=2)
    other_amount = models.DecimalField(max_digits=12, decimal_places=2)
    currency = models.CharField(max_length=3)
    allocation_method = models.CharField(max_length=20, choices=[("automatic", "Automatic"), ("manual", "Reviewed allocation")])
    reason = models.CharField(max_length=500)
    source_snapshot = models.JSONField(default=dict)

    class Meta:
        indexes = [models.Index(fields=["tenant", "collection_date", "batch"])]
        constraints = [
            models.CheckConstraint(condition=Q(tuition_amount__gte=0, other_amount__gte=0), name="tuition_allocation_nonnegative"),
        ]


class TuitionPaymentAdjustment(PayrollOwned):
    class Kind(models.TextChoices):
        REFUND = "refund", "Refund"
        REVERSAL = "reversal", "Reversal"
        CANCELLATION = "cancellation", "Cancellation"

    allocation = models.ForeignKey(TuitionPaymentAllocation, on_delete=models.PROTECT, related_name="adjustments")
    kind = models.CharField(max_length=20, choices=Kind.choices)
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    tuition_amount = models.DecimalField(max_digits=12, decimal_places=2)
    adjustment_date = models.DateField()
    reason = models.CharField(max_length=500)
    reference_number = models.CharField(max_length=100, blank=True)
    idempotency_key = models.UUIDField(default=uuid.uuid4, unique=True)
    ledger_entry = models.OneToOneField("StudentLedgerEntry", on_delete=models.PROTECT, related_name="tuition_adjustment")

    class Meta:
        ordering = ["-adjustment_date", "-id"]
        indexes = [models.Index(fields=["tenant", "adjustment_date"])]
        constraints = [
            models.CheckConstraint(condition=Q(amount__gt=0, tuition_amount__gte=0, tuition_amount__lte=F("amount")), name="tuition_adjustment_amounts"),
        ]


class PayrollRecord(PayrollOwned):
    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        PENDING = "pending_review", "Pending Review"
        APPROVED = "approved", "Approved"
        PARTIAL = "partially_paid", "Partially Paid"
        PAID = "paid", "Paid"
        CANCELLED = "cancelled", "Cancelled"

    profile = models.ForeignKey(SalaryProfile, on_delete=models.PROTECT, related_name="payrolls")
    month = models.PositiveSmallIntegerField()
    year = models.PositiveIntegerField()
    period_calendar = models.CharField(max_length=12, choices=[("gregorian", "Gregorian"), ("shamsi", "Shamsi")])
    period_start = models.DateField()
    period_end = models.DateField()
    currency = models.CharField(max_length=3, default="AFN")
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.DRAFT)
    base_amount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    percentage_amount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    gross_amount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    bonus_amount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    deduction_amount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    recovery_amount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    correction_amount = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    net_payable = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    employee_snapshot = models.JSONField(default=dict)
    calculation_snapshot = models.JSONField(default=dict)
    input_fingerprint = models.CharField(max_length=64)
    revision = models.PositiveIntegerField(default=1)
    approved_by = models.ForeignKey("User", on_delete=models.PROTECT, null=True, blank=True, related_name="approved_payrolls")
    approved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-period_start", "id"]
        indexes = [models.Index(fields=["tenant", "period_start", "status"])]
        constraints = [
            models.UniqueConstraint(fields=["profile", "period_start"], name="payroll_employee_period_unique"),
            models.UniqueConstraint(fields=["profile", "year", "month", "period_calendar"], name="payroll_employee_month_unique"),
            models.CheckConstraint(condition=Q(period_end__gte=F("period_start"), month__gte=1, month__lte=12), name="payroll_period_valid"),
            models.CheckConstraint(condition=Q(base_amount__gte=0, bonus_amount__gte=0, deduction_amount__gte=0, recovery_amount__gte=0), name="payroll_unsigned_totals"),
            models.CheckConstraint(condition=Q(gross_amount=Round(F("base_amount") + F("percentage_amount"), 2)), name="payroll_gross_consistent"),
            models.CheckConstraint(condition=Q(net_payable=Round(F("gross_amount") + F("bonus_amount") - F("deduction_amount") - F("recovery_amount") + F("correction_amount"), 2)), name="payroll_net_consistent"),
        ]

    @property
    def is_locked(self):
        return self.status in {self.Status.APPROVED, self.Status.PARTIAL, self.Status.PAID, self.Status.CANCELLED}


class PayrollContribution(PayrollOwned):
    payroll = models.ForeignKey(PayrollRecord, on_delete=models.PROTECT, related_name="contributions")
    allocation = models.ForeignKey(TuitionPaymentAllocation, on_delete=models.PROTECT, related_name="payroll_contributions")
    payment_adjustment = models.ForeignKey(TuitionPaymentAdjustment, on_delete=models.PROTECT, null=True, blank=True, related_name="payroll_contributions")
    agreement = models.ForeignKey(SalaryAgreement, on_delete=models.PROTECT, related_name="contributions")
    class_agreement = models.ForeignKey(TeacherClassSalaryAgreement, on_delete=models.PROTECT, related_name="contributions")
    collection_date = models.DateField()
    transaction_date = models.DateField()
    eligible_amount = models.DecimalField(max_digits=12, decimal_places=2)
    percentage = models.DecimalField(max_digits=5, decimal_places=2)
    earnings = models.DecimalField(max_digits=14, decimal_places=2)
    snapshot = models.JSONField(default=dict)

    class Meta:
        ordering = ["transaction_date", "id"]
        constraints = [
            models.UniqueConstraint(fields=["payroll", "allocation"], condition=Q(payment_adjustment__isnull=True), name="payroll_collection_once"),
            models.UniqueConstraint(fields=["payroll", "payment_adjustment"], condition=Q(payment_adjustment__isnull=False), name="payroll_refund_once"),
            models.CheckConstraint(condition=Q(percentage__gte=0, percentage__lte=100), name="payroll_contribution_percentage"),
        ]


class SalaryAdvance(PayrollOwned):
    profile = models.ForeignKey(SalaryProfile, on_delete=models.PROTECT, related_name="advances")
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    currency = models.CharField(max_length=3, default="AFN")
    advance_date = models.DateField(default=timezone.localdate)
    payment_method = models.CharField(max_length=20, choices=[("cash", "Cash"), ("bank", "Bank"), ("card", "Card"), ("mobile_money", "Mobile Money"), ("other", "Other")])
    reference_number = models.CharField(max_length=100, blank=True)
    reason = models.CharField(max_length=500)
    idempotency_key = models.UUIDField(default=uuid.uuid4, unique=True)
    expense = models.OneToOneField("Expenses", on_delete=models.PROTECT, related_name="salary_advance")

    class Meta:
        ordering = ["-advance_date", "-id"]
        constraints = [models.CheckConstraint(condition=Q(amount__gt=0), name="salary_advance_positive")]


class PayrollAdjustment(PayrollOwned):
    class Kind(models.TextChoices):
        BONUS = "bonus", "Bonus"
        DEDUCTION = "deduction", "Deduction"
        RECOVERY = "recovery", "Advance recovery"
        CORRECTION = "correction", "Payroll correction"

    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        APPROVED = "approved", "Approved"
        CANCELLED = "cancelled", "Cancelled"

    profile = models.ForeignKey(SalaryProfile, on_delete=models.PROTECT, related_name="adjustments")
    kind = models.CharField(max_length=20, choices=Kind.choices)
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    currency = models.CharField(max_length=3, default="AFN")
    adjustment_date = models.DateField()
    reason = models.CharField(max_length=500)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING)
    advance = models.ForeignKey(SalaryAdvance, on_delete=models.PROTECT, null=True, blank=True, related_name="recoveries")
    source_payroll = models.ForeignKey(PayrollRecord, on_delete=models.PROTECT, null=True, blank=True, related_name="corrections")
    source_fingerprint = models.CharField(max_length=64, blank=True)
    correction_snapshot = models.JSONField(default=dict)
    payroll = models.ForeignKey(PayrollRecord, on_delete=models.PROTECT, null=True, blank=True, related_name="adjustments")
    approved_by = models.ForeignKey("User", on_delete=models.PROTECT, null=True, blank=True, related_name="approved_payroll_adjustments")
    approved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-adjustment_date", "-id"]
        indexes = [models.Index(fields=["tenant", "profile", "adjustment_date"])]
        constraints = [
            models.CheckConstraint(condition=(Q(kind="correction", source_payroll__isnull=False) & ~Q(amount=0)) | Q(kind__in=["bonus", "deduction"], amount__gt=0, source_payroll__isnull=True, advance__isnull=True) | Q(kind="recovery", amount__gt=0, advance__isnull=False, source_payroll__isnull=True), name="payroll_adjustment_kind_valid"),
            models.UniqueConstraint(fields=["source_payroll", "source_fingerprint"], condition=Q(kind="correction") & ~Q(status="cancelled"), name="payroll_correction_once"),
        ]


class SalaryPayment(PayrollOwned):
    payroll = models.ForeignKey(PayrollRecord, on_delete=models.PROTECT, related_name="payments")
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    payment_date = models.DateField(default=timezone.localdate)
    payment_method = models.CharField(max_length=20, choices=[("cash", "Cash"), ("bank", "Bank"), ("card", "Card"), ("mobile_money", "Mobile Money"), ("other", "Other")])
    reference_number = models.CharField(max_length=100, blank=True)
    notes = models.CharField(max_length=500, blank=True)
    idempotency_key = models.UUIDField(default=uuid.uuid4, unique=True)
    expense = models.OneToOneField("Expenses", on_delete=models.PROTECT, related_name="salary_payment")

    class Meta:
        ordering = ["-payment_date", "-id"]
        constraints = [models.CheckConstraint(condition=Q(amount__gt=0), name="salary_payment_positive")]


class PayrollAuditEvent(PayrollOwned):
    profile = models.ForeignKey(SalaryProfile, on_delete=models.PROTECT, related_name="audit_events")
    payroll = models.ForeignKey(PayrollRecord, on_delete=models.PROTECT, null=True, blank=True, related_name="audit_events")
    action = models.CharField(max_length=60)
    reason = models.TextField(blank=True)
    data = models.JSONField(default=dict)

    class Meta:
        ordering = ["created_at", "id"]
