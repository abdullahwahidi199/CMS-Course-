from decimal import Decimal

from django.db import IntegrityError, OperationalError
from django.db.models import Prefetch
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.template.loader import render_to_string
from rest_framework import mixins, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import APIException, ValidationError
from rest_framework.response import Response

from .models import (
    Classes, Enrollment, Payment, PayrollAdjustment, PayrollRecord, SalaryAdvance,
    SalaryAgreement, SalaryPayment, SalaryProfile, Staff, TeacherClassSalaryAgreement, Teachers,
)
from .payroll_permissions import PayrollPermission
from .payroll_serializers import (
    AdjustmentInput, AdjustmentSerializer, AdvanceInput, AdvanceSerializer, AgreementInput,
    AgreementSerializer, AllocationInput, AllocationSerializer, AuditSerializer, ClassAgreementInput,
    ClassAgreementSerializer, BulkClassAgreementInput, CloseInput, CollectionSerializer, CorrectionInput, PeriodInput,
    PreviewInput, ProfileInput, ProfileSerializer, ProfileStatusInput, ReasonInput, IncludeCollectionsInput,
    SalaryPaymentInput, SalaryPaymentSerializer, PayrollSerializer, TuitionAdjustmentInput,
    TuitionAdjustmentSerializer,
)
from .services import payroll_service as service
from .services.payroll_collections import allocate_collection, adjust_collection
from .services.payroll_common import canonical, period
from .services.payroll_reporting import csv_report, payroll_report


class PayrollWriteConflict(APIException):
    status_code = 409
    default_detail = "Another financial request is in progress or conflicts with an existing record. Refresh and retry the same request."


class PayrollViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    permission_classes = [PayrollPermission]
    permission_map = {"list": "view", "retrieve": "view"}
    filter_fields = {}

    def handle_exception(self, exc):
        if isinstance(exc, (IntegrityError, OperationalError)):
            exc = PayrollWriteConflict()
        return super().handle_exception(exc)

    def get_queryset(self):
        queryset = super().get_queryset().filter(tenant_id=self.request.user.tenant_id)
        for parameter, lookup in self.filter_fields.items():
            value = self.request.query_params.get(parameter)
            if value not in (None, ""):
                try:
                    if parameter in ("profile", "payroll", "month", "year"):
                        value = int(value)
                    elif parameter == "active":
                        if value.lower() not in ("true", "false", "1", "0"):
                            raise ValueError()
                        value = value.lower() in ("true", "1")
                    queryset = queryset.filter(**{lookup: value})
                except (ValueError, TypeError) as exc:
                    raise ValidationError({parameter: "A valid filter value is required."}) from exc
        params = self.request.query_params
        category = params.get("category")
        if category in ("teacher", "staff") and hasattr(queryset.model, "profile"):
            queryset = queryset.filter(profile__teacher__isnull=(category == "staff"))
        if queryset.model is SalaryPayment:
            if category in ("teacher", "staff"):
                queryset = queryset.filter(payroll__employee_snapshot__category=category)
            if params.get("currency"):
                queryset = queryset.filter(payroll__currency=params["currency"].upper())
        day_field = {SalaryPayment: "payment_date", PayrollAdjustment: "adjustment_date"}.get(queryset.model)
        if day_field and params.get("month") and params.get("year"):
            _, _, _, start, end = period(params["month"], params["year"], params.get("period_calendar", "gregorian"))
            queryset = queryset.filter(**{day_field + "__range": (start, end)})
        return queryset

    def validated(self, serializer_class):
        serializer = serializer_class(data=self.request.data, context={"request": self.request})
        serializer.is_valid(raise_exception=True)
        return serializer.validated_data


class SalaryProfileViewSet(PayrollViewSet):
    queryset = SalaryProfile.objects.select_related("teacher", "staff").prefetch_related("agreements", "class_agreements__batch", Prefetch("teacher__classes", queryset=Classes.objects.all(), to_attr="salary_classes"))
    serializer_class = ProfileSerializer
    permission_map = {**PayrollViewSet.permission_map, "create": "create_agreements",
                      "workspace_options": "view", "set_status": "update_agreements", "history": "view"}
    filter_fields = {"active": "is_active"}

    def get_queryset(self):
        queryset = super().get_queryset()
        category = self.request.query_params.get("category")
        if category in ("teacher", "staff"):
            queryset = queryset.filter(teacher__isnull=(category == "staff"))
        search = self.request.query_params.get("search")
        if search:
            from django.db.models import Q
            queryset = queryset.filter(Q(teacher__full_name__icontains=search) | Q(staff__name__icontains=search))
        return queryset.order_by("id")

    def create(self, request):
        profile = service.create_profile(actor=request.user, **self.validated(ProfileInput))
        return Response(self.get_serializer(profile).data, status=201)

    @action(detail=False, methods=["get"], url_path="workspace-options")
    def workspace_options(self, request):
        tenant = request.user.tenant_id
        return Response({
            "teachers": list(Teachers.objects.filter(tenant_id=tenant).values("id", "full_name", "subject", "department")),
            "staff": list(Staff.objects.filter(tenant_id=tenant).values("id", "name", "role")),
            "classes": list(Classes.objects.filter(tenant_id=tenant).values("id", "name", "course_id")),
            "enrollments": list(Enrollment.objects.filter(tenant_id=tenant).values("id", "student_id", "student__name", "batch_id", "batch__name")),
            "payment_methods": [{"value": value, "label": label} for value, label in Payment.Method.choices],
            "branch_support": False,
        })

    @action(detail=True, methods=["post"], url_path="set-status")
    def set_status(self, request, pk=None):
        profile = service.set_profile_status(actor=request.user, profile=self.get_object(), **self.validated(ProfileStatusInput))
        return Response(self.get_serializer(profile).data)

    @action(detail=True, methods=["get"])
    def history(self, request, pk=None):
        profile = self.get_object()
        return Response(AuditSerializer(profile.audit_events.all(), many=True).data)


class SalaryAgreementViewSet(PayrollViewSet):
    queryset = SalaryAgreement.objects.select_related("profile")
    serializer_class = AgreementSerializer
    permission_map = {**PayrollViewSet.permission_map, "create": "view", "close": "update_agreements"}
    filter_fields = {"profile": "profile_id"}

    def create(self, request):
        agreement = service.configure_agreement(actor=request.user, **self.validated(AgreementInput))
        return Response(self.get_serializer(agreement).data, status=201)

    @action(detail=True, methods=["post"])
    def close(self, request, pk=None):
        agreement = service.close_agreement(actor=request.user, agreement=self.get_object(), **self.validated(CloseInput))
        return Response(self.get_serializer(agreement).data)


class TeacherClassAgreementViewSet(SalaryAgreementViewSet):
    queryset = TeacherClassSalaryAgreement.objects.select_related("profile", "batch")
    serializer_class = ClassAgreementSerializer
    permission_map = {**SalaryAgreementViewSet.permission_map, "partial_update": "update_agreements", "bulk": "view"}

    def create(self, request):
        agreement = service.configure_class_share(actor=request.user, **self.validated(ClassAgreementInput))
        return Response(self.get_serializer(agreement).data, status=201)

    @action(detail=False, methods=["post"])
    def bulk(self, request):
        agreements = service.configure_class_shares(actor=request.user, **self.validated(BulkClassAgreementInput))
        return Response({"count": len(agreements), "agreements": self.get_serializer(agreements, many=True).data})

    def partial_update(self, request, pk=None):
        agreement = service.update_class_share(actor=request.user, agreement=self.get_object(),
                                               **self.validated(ClassAgreementInput))
        return Response(self.get_serializer(agreement).data)


class MonthlyPayrollViewSet(PayrollViewSet):
    queryset = PayrollRecord.objects.select_related("profile__teacher", "profile__staff").prefetch_related("payments", "audit_events__created_by")
    serializer_class = PayrollSerializer
    filter_fields = {"profile": "profile_id", "month": "month", "year": "year", "status": "status", "period_calendar": "period_calendar", "currency": "currency"}
    permission_map = {
        **PayrollViewSet.permission_map, "generate": "generate", "preview": "view",
        "recalculate": "generate", "submit": "review", "return_to_draft": "review",
        "approve": "approve", "cancel": "correct", "pay": "pay", "reconcile": "view",
        "correct": "correct", "receipt": "print", "overview": "view", "include_collections": "approve",
    }

    def get_queryset(self):
        queryset = super().get_queryset()
        category = self.request.query_params.get("category")
        if category in ("teacher", "staff"):
            queryset = queryset.filter(employee_snapshot__category=category)
        return queryset

    @action(detail=False, methods=["get"])
    def overview(self, request):
        params = request.query_params
        if params.get("profile") and not params["profile"].isdigit():
            raise ValidationError({"profile": "A valid salary profile is required."})
        report = payroll_report(actor=request.user, params=params, permission="view")
        return Response({key: report[key] for key in ("summary", "trend", "categories")})

    @action(detail=False, methods=["post"])
    def generate(self, request):
        created, existing = service.generate_payroll(actor=request.user, **self.validated(PeriodInput))
        return Response({"created": self.get_serializer(created, many=True).data,
                         "existing": self.get_serializer(existing, many=True).data}, status=201 if created else 200)

    @action(detail=False, methods=["post"])
    def preview(self, request):
        data = self.validated(PreviewInput)
        profile = get_object_or_404(SalaryProfile, pk=data["profile"], tenant_id=request.user.tenant_id)
        result = service.preview_payroll(actor=request.user, profile=profile, month=data["month"], year=data["year"], period_calendar=data["period_calendar"])
        return Response(result)

    @action(detail=True, methods=["post"])
    def recalculate(self, request, pk=None):
        record = service.recalculate_payroll(actor=request.user, record=self.get_object(), **self.validated(ReasonInput))
        return Response(self.get_serializer(record).data)

    def _transition(self, request, action_name, require_reason=False):
        reason = self.validated(ReasonInput)["reason"] if require_reason else ""
        record = service.transition_payroll(actor=request.user, record=self.get_object(), action=action_name, reason=reason)
        return Response(self.get_serializer(record).data)

    @action(detail=True, methods=["post"])
    def submit(self, request, pk=None):
        return self._transition(request, "submit")

    @action(detail=True, methods=["post"], url_path="return-to-draft")
    def return_to_draft(self, request, pk=None):
        return self._transition(request, "return_to_draft", True)

    @action(detail=True, methods=["post"])
    def approve(self, request, pk=None):
        return self._transition(request, "approve")

    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        return self._transition(request, "cancel", True)

    @action(detail=True, methods=["post"])
    def pay(self, request, pk=None):
        payment = service.record_salary_payment(actor=request.user, record=self.get_object(), **self.validated(SalaryPaymentInput))
        return Response(SalaryPaymentSerializer(payment).data, status=201)

    @action(detail=True, methods=["post"], url_path="include-collections")
    def include_collections(self, request, pk=None):
        record = service.include_collection_earnings(actor=request.user, record=self.get_object(),
                                                    **self.validated(IncludeCollectionsInput))
        return Response(self.get_serializer(record).data)

    @action(detail=True, methods=["get"])
    def reconcile(self, request, pk=None):
        return Response(canonical(service.reconciliation(self.get_object())))

    @action(detail=True, methods=["post"])
    def correct(self, request, pk=None):
        correction = service.create_correction(actor=request.user, record=self.get_object(), **self.validated(CorrectionInput))
        return Response(AdjustmentSerializer(correction).data, status=201)

    @action(detail=True, methods=["get"])
    def receipt(self, request, pk=None):
        record = self.get_object()
        paid = sum((item.amount for item in record.payments.all()), Decimal("0.00"))
        body = render_to_string("app/salary_receipt.html", {
            "record": record, "center": request.user.tenant, "employee": record.employee_snapshot,
            "logo_url": request.build_absolute_uri(request.user.tenant.logo.url) if request.user.tenant.logo else "",
            "breakdown": record.calculation_snapshot.get("class_breakdown", []),
            "segments": record.calculation_snapshot.get("fixed_segments", []),
            "paid": paid, "outstanding": max(record.net_payable - paid, Decimal("0.00")),
            "debit": max(paid - record.net_payable, Decimal("0.00")),
        })
        response = HttpResponse(body, content_type="text/html; charset=utf-8")
        response["Content-Disposition"] = f'inline; filename="salary-{record.pk}.html"'
        return response


class SalaryAdvanceViewSet(PayrollViewSet):
    queryset = SalaryAdvance.objects.select_related("profile__teacher", "profile__staff").prefetch_related("recoveries")
    serializer_class = AdvanceSerializer
    filter_fields = {"profile": "profile_id", "currency": "currency"}
    permission_map = {**PayrollViewSet.permission_map, "create": "manage_advances"}

    def create(self, request):
        advance = service.issue_advance(actor=request.user, **self.validated(AdvanceInput))
        return Response(self.get_serializer(advance).data, status=201)


class PayrollAdjustmentViewSet(PayrollViewSet):
    queryset = PayrollAdjustment.objects.select_related("profile__teacher", "profile__staff", "advance", "payroll")
    serializer_class = AdjustmentSerializer
    filter_fields = {"profile": "profile_id", "kind": "kind", "status": "status", "currency": "currency"}
    permission_map = {**PayrollViewSet.permission_map, "create": "view", "approve": "approve", "cancel": "view"}

    def create(self, request):
        adjustment = service.create_adjustment(actor=request.user, **self.validated(AdjustmentInput))
        return Response(self.get_serializer(adjustment).data, status=201)

    @action(detail=True, methods=["post"])
    def approve(self, request, pk=None):
        adjustment = service.transition_adjustment(actor=request.user, adjustment=self.get_object(), action="approve")
        return Response(self.get_serializer(adjustment).data)

    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        adjustment = service.transition_adjustment(actor=request.user, adjustment=self.get_object(), action="cancel", **self.validated(ReasonInput))
        return Response(self.get_serializer(adjustment).data)


class SalaryPaymentViewSet(PayrollViewSet):
    queryset = SalaryPayment.objects.select_related("payroll", "created_by")
    serializer_class = SalaryPaymentSerializer
    filter_fields = {"payroll": "payroll_id", "profile": "payroll__profile_id"}


class PayrollCollectionViewSet(PayrollViewSet):
    queryset = Payment.objects.select_related("invoice__student", "invoice__batch", "tuition_allocation").prefetch_related("tuition_allocation__adjustments")
    serializer_class = CollectionSerializer
    permission_map = {**PayrollViewSet.permission_map, "allocate": "allocate_collections", "adjust": "fees.refund"}

    def get_queryset(self):
        queryset = super().get_queryset()
        params = self.request.query_params
        if params.get("month") and params.get("year"):
            _, _, _, start, end = period(params["month"], params["year"], params.get("period_calendar", "gregorian"))
            queryset = queryset.filter(payment_date__range=(start, end))
        if params.get("unallocated") == "true":
            queryset = queryset.filter(tuition_allocation__isnull=True)
        return queryset

    @action(detail=True, methods=["post"])
    def allocate(self, request, pk=None):
        allocation = allocate_collection(actor=request.user, payment=self.get_object(), **self.validated(AllocationInput))
        return Response(AllocationSerializer(allocation).data)

    @action(detail=True, methods=["post"])
    def adjust(self, request, pk=None):
        adjustment = adjust_collection(actor=request.user, payment=self.get_object(), **self.validated(TuitionAdjustmentInput))
        return Response(TuitionAdjustmentSerializer(adjustment).data, status=201)


class PayrollReportViewSet(viewsets.ViewSet):
    permission_classes = [PayrollPermission]
    permission_map = {"list": "reports"}

    def list(self, request):
        params = request.query_params
        if params.get("profile") and (not params["profile"].isdigit() or int(params["profile"]) <= 0):
            raise ValidationError({"profile": "A valid salary profile is required."})
        report = payroll_report(actor=request.user, params=params)
        if params.get("export") == "csv":
            dataset = params.get("dataset", "payroll")
            if dataset not in ("payroll", "class_earnings", "payments", "advances", "adjustments", "categories", "trend", "fixed_salaries", "percentage_salaries", "outstanding"):
                raise ValidationError({"dataset": "Unknown payroll report dataset."})
            return csv_report(actor=request.user, rows=report[dataset], dataset=dataset)
        return Response(report)
