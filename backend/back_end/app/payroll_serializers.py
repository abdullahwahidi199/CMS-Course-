"""Payroll APIs use ISO dates; period_calendar explicitly selects month boundaries."""
from decimal import Decimal

from django.db.models import Sum
from rest_framework import serializers

from .models import (
    Classes, Enrollment, PayrollAdjustment, PayrollAuditEvent, PayrollRecord,
    SalaryAdvance, SalaryAgreement, SalaryPayment, SalaryProfile, Staff,
    TeacherClassSalaryAgreement, Teachers, TuitionPaymentAdjustment, TuitionPaymentAllocation,
    Payment,
)
from .services.payroll_service import advance_balances, additional_collection_earnings


class ScopedInput(serializers.Serializer):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        actor = getattr(self.context.get("request"), "user", None)
        for field in self.fields.values():
            if isinstance(field, serializers.PrimaryKeyRelatedField) and field.queryset is not None:
                field.queryset = field.queryset.filter(tenant_id=getattr(actor, "tenant_id", None))


def money_field(**kwargs):
    return serializers.DecimalField(max_digits=14, decimal_places=2, **kwargs)


class ProfileInput(ScopedInput):
    teacher = serializers.PrimaryKeyRelatedField(queryset=Teachers.objects.all(), required=False, allow_null=True)
    staff = serializers.PrimaryKeyRelatedField(queryset=Staff.objects.all(), required=False, allow_null=True)


class AgreementInput(ScopedInput):
    profile = serializers.PrimaryKeyRelatedField(queryset=SalaryProfile.objects.all())
    salary_type = serializers.ChoiceField(choices=SalaryAgreement.Type.choices)
    fixed_amount = money_field(required=False, default=Decimal("0"), min_value=Decimal("0"))
    currency = serializers.CharField(min_length=3, max_length=3, default="AFN")
    effective_from = serializers.DateField()
    effective_to = serializers.DateField(required=False, allow_null=True)
    reason = serializers.CharField(max_length=500)


class ClassShareInput(ScopedInput):
    profile = serializers.PrimaryKeyRelatedField(queryset=SalaryProfile.objects.filter(teacher__isnull=False))
    percentage = serializers.DecimalField(max_digits=5, decimal_places=2, min_value=Decimal("0"), max_value=Decimal("100"))
    effective_from = serializers.DateField()
    effective_to = serializers.DateField(required=False, allow_null=True)
    reason = serializers.CharField(max_length=500)


class ClassAgreementInput(ClassShareInput):
    batch = serializers.PrimaryKeyRelatedField(queryset=Classes.objects.all())


class BulkClassAgreementInput(ClassShareInput):
    batches = serializers.ListField(child=serializers.IntegerField(min_value=1), allow_empty=False)

    def validate_batches(self, value):
        if len(value) != len(set(value)):
            raise serializers.ValidationError("Select each class only once.")
        return value


class ReasonInput(serializers.Serializer):
    reason = serializers.CharField(max_length=500)


class CloseInput(ReasonInput):
    effective_to = serializers.DateField()


class ProfileStatusInput(ReasonInput):
    is_active = serializers.BooleanField()


class PeriodInput(serializers.Serializer):
    month = serializers.IntegerField(min_value=1, max_value=12)
    year = serializers.IntegerField(min_value=1200, max_value=9998)
    period_calendar = serializers.ChoiceField(choices=["gregorian", "shamsi"])
    currency = serializers.CharField(min_length=3, max_length=3, required=False, allow_blank=True)
    category = serializers.ChoiceField(choices=["teacher", "staff"], required=False, allow_blank=True)
    profile_ids = serializers.ListField(child=serializers.IntegerField(min_value=1), required=False)


class PreviewInput(PeriodInput):
    profile = serializers.IntegerField(min_value=1)


class CashInput(serializers.Serializer):
    amount_paid = money_field(min_value=Decimal("0.01"))
    payment_method = serializers.ChoiceField(choices=Payment.Method.choices)
    idempotency_key = serializers.UUIDField()
    reference_number = serializers.CharField(max_length=100, required=False, allow_blank=True, default="")


class IncludeCollectionsInput(serializers.Serializer):
    expected_fingerprint = serializers.CharField(min_length=64, max_length=64)


class SalaryPaymentInput(CashInput):
    payment_date = serializers.DateField()
    notes = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")
    include_new_collections = serializers.BooleanField(required=False, default=False)
    expected_fingerprint = serializers.CharField(min_length=64, max_length=64, required=False, allow_blank=True, default="")


class AdvanceInput(ScopedInput, CashInput):
    profile = serializers.PrimaryKeyRelatedField(queryset=SalaryProfile.objects.all())
    advance_date = serializers.DateField()
    currency = serializers.CharField(min_length=3, max_length=3, default="AFN")
    reason = serializers.CharField(max_length=500)


class AdjustmentInput(ScopedInput):
    profile = serializers.PrimaryKeyRelatedField(queryset=SalaryProfile.objects.all())
    kind = serializers.ChoiceField(choices=["bonus", "deduction", "recovery"])
    amount_paid = money_field(min_value=Decimal("0.01"))
    currency = serializers.CharField(min_length=3, max_length=3, default="AFN")
    adjustment_date = serializers.DateField()
    reason = serializers.CharField(max_length=500)
    advance = serializers.PrimaryKeyRelatedField(queryset=SalaryAdvance.objects.all(), required=False, allow_null=True)


class CorrectionInput(ReasonInput):
    adjustment_date = serializers.DateField()


class AllocationInput(ScopedInput):
    legacy_tuition_override = serializers.BooleanField(required=False, default=False)
    tuition_amount = money_field(min_value=Decimal("0"))
    currency = serializers.CharField(min_length=3, max_length=3)
    reason = serializers.CharField(max_length=500)
    enrollment = serializers.PrimaryKeyRelatedField(queryset=Enrollment.objects.all(), required=False, allow_null=True)


class TuitionAdjustmentInput(ReasonInput):
    kind = serializers.ChoiceField(choices=TuitionPaymentAdjustment.Kind.choices)
    amount_paid = money_field(min_value=Decimal("0.01"))
    tuition_amount = money_field(min_value=Decimal("0"))
    adjustment_date = serializers.DateField()
    idempotency_key = serializers.UUIDField()
    reference_number = serializers.CharField(max_length=100, required=False, allow_blank=True, default="")


class ReadOnlyModelSerializer(serializers.ModelSerializer):
    def get_fields(self):
        fields = super().get_fields()
        for field in fields.values():
            field.read_only = True
        return fields


class AgreementSerializer(ReadOnlyModelSerializer):
    class Meta:
        model = SalaryAgreement
        fields = "__all__"


class ClassAgreementSerializer(ReadOnlyModelSerializer):
    batch_name = serializers.CharField(source="batch.name")

    class Meta:
        model = TeacherClassSalaryAgreement
        fields = "__all__"


class AuditSerializer(ReadOnlyModelSerializer):
    actor = serializers.CharField(source="created_by.username")

    class Meta:
        model = PayrollAuditEvent
        fields = "__all__"


class ProfileSerializer(ReadOnlyModelSerializer):
    employee_name = serializers.CharField()
    category = serializers.CharField()
    position = serializers.CharField()
    department = serializers.CharField()
    agreements = AgreementSerializer(many=True)
    class_agreements = ClassAgreementSerializer(many=True)
    assigned_classes = serializers.SerializerMethodField()

    def get_assigned_classes(self, obj):
        if not obj.teacher_id:
            return []
        classes = getattr(obj.teacher, "salary_classes", None)
        if classes is not None:
            return [{key: getattr(batch, key) for key in ("id", "name", "is_active", "is_archived")} for batch in classes if batch.tenant_id == obj.tenant_id]
        return list(obj.teacher.classes.filter(tenant_id=obj.tenant_id).values("id", "name", "is_active", "is_archived"))

    class Meta:
        model = SalaryProfile
        fields = ["id", "teacher", "staff", "employee_name", "category", "position", "department", "is_active", "agreements", "class_agreements", "assigned_classes"]


class SalaryPaymentSerializer(ReadOnlyModelSerializer):
    employee_name = serializers.CharField(source="payroll.employee_snapshot.name")
    currency = serializers.CharField(source="payroll.currency")
    recorded_by = serializers.CharField(source="created_by.username")

    class Meta:
        model = SalaryPayment
        fields = "__all__"


class PayrollSerializer(ReadOnlyModelSerializer):
    payments = SalaryPaymentSerializer(many=True)
    audit_events = AuditSerializer(many=True)
    paid_amount = serializers.SerializerMethodField()
    outstanding_amount = serializers.SerializerMethodField()
    employee_debit = serializers.SerializerMethodField()
    additional_earnings = serializers.SerializerMethodField()

    def get_additional_earnings(self, obj):
        result = additional_collection_earnings(obj)
        if getattr(self.context.get("view"), "action", None) == "list":
            result.pop("rows", None)
        return result

    def get_paid_amount(self, obj):
        return str(sum((payment.amount for payment in obj.payments.all()), Decimal("0.00")))

    def get_outstanding_amount(self, obj):
        return str(max(obj.net_payable - Decimal(self.get_paid_amount(obj)), Decimal("0.00")))

    def get_employee_debit(self, obj):
        return str(max(Decimal(self.get_paid_amount(obj)) - obj.net_payable, Decimal("0.00")))

    def get_fields(self):
        fields = super().get_fields()
        if getattr(self.context.get("view"), "action", None) == "list":
            for name in ("calculation_snapshot", "audit_events", "payments"):
                fields.pop(name, None)
        return fields

    class Meta:
        model = PayrollRecord
        fields = "__all__"


class AdvanceSerializer(ReadOnlyModelSerializer):
    employee_name = serializers.CharField(source="profile.employee_name")
    balances = serializers.SerializerMethodField()
    recoveries = serializers.SerializerMethodField()

    def get_balances(self, obj):
        return {name: str(value) for name, value in advance_balances(obj).items()}

    def get_recoveries(self, obj):
        return list(obj.recoveries.values("id", "amount", "adjustment_date", "status", "payroll_id"))

    class Meta:
        model = SalaryAdvance
        fields = "__all__"


class AdjustmentSerializer(ReadOnlyModelSerializer):
    employee_name = serializers.CharField(source="profile.employee_name")

    class Meta:
        model = PayrollAdjustment
        fields = "__all__"


class TuitionAdjustmentSerializer(ReadOnlyModelSerializer):
    class Meta:
        model = TuitionPaymentAdjustment
        fields = "__all__"


class AllocationSerializer(ReadOnlyModelSerializer):
    adjustments = TuitionAdjustmentSerializer(many=True)
    refundable_amount = serializers.SerializerMethodField()
    refundable_tuition = serializers.SerializerMethodField()

    def get_refundable_amount(self, obj):
        refunded = sum((row.amount for row in obj.adjustments.all()), Decimal("0.00"))
        return str(obj.tuition_amount + obj.other_amount - refunded)

    def get_refundable_tuition(self, obj):
        refunded = sum((row.tuition_amount for row in obj.adjustments.all()), Decimal("0.00"))
        return str(obj.tuition_amount - refunded)

    class Meta:
        model = TuitionPaymentAllocation
        fields = "__all__"


class CollectionSerializer(ReadOnlyModelSerializer):
    allocation = AllocationSerializer(source="tuition_allocation")
    student_id = serializers.IntegerField(source="invoice.student_id")
    original_enrollment = serializers.IntegerField(source="invoice.enrollment_id", allow_null=True)
    suggested_currency = serializers.SerializerMethodField()

    def get_suggested_currency(self, obj):
        from .services.payroll_collections import payment_currency
        return payment_currency(obj)
    student_name = serializers.CharField(source="invoice.student.name")
    invoice_number = serializers.CharField(source="invoice.invoice_number")
    batch_name = serializers.CharField(source="invoice.batch.name", default="")
    invoice_tuition_charge = money_field(source="invoice.monthly_fee")
    academic_month = serializers.IntegerField(source="invoice.billing_month")
    academic_year = serializers.IntegerField(source="invoice.billing_year")

    class Meta:
        model = Payment
        fields = ["id", "receipt_number", "invoice_number", "student_name", "enrollment", "batch_name",
                  "payment_date", "amount_paid", "payment_method", "academic_month", "academic_year",
                  "invoice_tuition_charge", "allocation", "student_id", "original_enrollment", "suggested_currency"]
