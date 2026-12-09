from .services.payroll_collections import collection_cash_total
from asyncio import Event
from django.shortcuts import render,get_object_or_404
from django.http import HttpResponse
from rest_framework.decorators import api_view,parser_classes
from rest_framework.response import Response
from django.db import transaction
from django.db.models import DecimalField, Exists, OuterRef, Prefetch, Q, Subquery, Value
from django.db.models.functions import Coalesce
from .models import Students,Teachers,Events,Classes,Attendance,AttendanceSession,Staff,Expenses,ExpenseCategory,Budget,RecurringExpense,RoomOfClass,Course,Enrollment,Role
from .models import Assessment, AssessmentResult, Invoice, Notification, Payment, StudentLedgerEntry
from .models import PromotionHistory
from .serializers import AdmissionSerializer, PromotionCreateSerializer, PromotionHistorySerializer, StudentsSerializer,StudentsListSerializer,TeachersSerializer,EventSerializer,ClassesSerializer,ClassesListSerializer,AttendanceSerializer,AttendanceRecordListSerializer,AttendanceSessionSerializer,AttendanceSessionListSerializer,StaffSerializer,ExpensesSerializer,ExpenseCategorySerializer,BudgetSerializer,RecurringExpenseSerializer,RoomSerializer,CourseSerializer,EnrollmentSerializer
from rest_framework.generics import RetrieveUpdateDestroyAPIView
from rest_framework.views import APIView
from rest_framework.parsers import JSONParser, MultiPartParser, FormParser
from datetime import date
from decimal import Decimal
from decimal import InvalidOperation
import json
from django.core.exceptions import ValidationError
from rest_framework import status
from django.db.models import Avg, Max, Min, Sum, Count
import traceback
from rest_framework import generics
from rest_framework.permissions import IsAuthenticated
from .models import ExpenseHistory
from .serializers import ExpenseHistorySerializer,UserSerializer
from rest_framework.decorators import api_view, permission_classes,action
from rest_framework.permissions import IsAuthenticated, IsAdminUser,AllowAny
from .models import Marks,Assignment,Submission
from .serializers import MarksSerializer,AssignmentSerializer,SubmissionSerializer,TenantSerializer,SuperAdminTenantSerializer
from rest_framework import viewsets, status
from rest_framework.exceptions import PermissionDenied, ValidationError as APIValidationError
from rest_framework.pagination import PageNumberPagination
from .serializers import AttendanceMarkSerializer
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
from django.utils import timezone
from django.utils.dateparse import parse_date
from datetime import timedelta
from django.utils.timezone import now
from .models import Tenant,User
from .services.admission_service import admit_student
from .services.enrollment_service import create_enrollment, transition_enrollment, transfer_enrollment
from .services.promotion_service import promote_student
from .services.staff_service import delete_staff
from .enterprise_permissions import HasRBACPermission
from .rbac import can
from .shamsi import convert_query_date, format_calendar_date, get_module_calendar, normalize_calendar_settings
from .student_eligibility import active_enrollment_q, active_student_q
from .querysets import assignment_submissions, batch_queryset, course_queryset, student_detail_queryset, teacher_queryset


def require_permission(user, code):
    if not can(user, code):
        return Response({"detail": "You do not have permission to perform this action."}, status=status.HTTP_403_FORBIDDEN)
    return None


def method_permission(resource, request):
    action = "view" if request.method in ["GET", "HEAD", "OPTIONS"] else "create" if request.method == "POST" else "update" if request.method in ["PUT", "PATCH"] else "delete"
    return require_permission(request.user, f"{resource}.{action}")

def get_tenant(request):
    return request.user.tenant

def is_teacher_user(user):
    return bool(user and user.role_id and user.role.slug == "teacher" and hasattr(user, "teacher_profile"))

def teacher_classes_queryset(user):
    return Classes.objects.filter(tenant=user.tenant, teachers=user.teacher_profile)

def user_can_access_class(user, batch):
    return not is_teacher_user(user) or batch.teachers.filter(id=user.teacher_profile.id).exists()

@api_view(['GET'])
@permission_classes([IsAuthenticated])
def get_current_tenant(request):
    serializer=TenantSerializer(get_tenant(request))
    return Response(serializer.data)
@api_view(["PUT", "PATCH"])
@permission_classes([IsAuthenticated])
@parser_classes([MultiPartParser, FormParser])
def update_tenant(request):
    if not request.user.is_super_admin and (not request.user.role_id or request.user.role.slug != "admin"):
        return Response(
            {"detail": "Only administrators can update institution settings."},
            status=status.HTTP_403_FORBIDDEN
        )
    tenant = get_tenant(request)

    data = {key: request.data.get(key) for key in request.data.keys()}
    if isinstance(data.get("notification_settings"), list):
        data["notification_settings"] = data["notification_settings"][0] if data["notification_settings"] else "{}"
    if isinstance(data.get("notification_settings"), str):
        try:
            data["notification_settings"] = json.loads(data["notification_settings"])
        except json.JSONDecodeError:
            return Response(
                {"notification_settings": "Invalid notification settings JSON."},
                status=status.HTTP_400_BAD_REQUEST,
            )
    if not isinstance(data.get("notification_settings"), dict):
        data["notification_settings"] = {}
    if isinstance(data.get("calendar_settings"), list):
        data["calendar_settings"] = data["calendar_settings"][0] if data["calendar_settings"] else "{}"
    if isinstance(data.get("calendar_settings"), str):
        try:
            data["calendar_settings"] = json.loads(data["calendar_settings"])
        except json.JSONDecodeError:
            return Response(
                {"calendar_settings": "Invalid calendar settings JSON."},
                status=status.HTTP_400_BAD_REQUEST,
            )
    if "calendar_settings" in data:
        notification_settings = dict(tenant.notification_settings or {})
        notification_settings["calendar_settings"] = normalize_calendar_settings(data.get("calendar_settings"))
        data.pop("calendar_settings", None)
        data["notification_settings"] = notification_settings

    serializer = TenantSerializer(
        tenant,
        data=data,
        partial=True
    )


    if serializer.is_valid():
        serializer.save()
        return Response(serializer.data)

    return Response(
        serializer.errors,
        status=status.HTTP_400_BAD_REQUEST
    )

@api_view(["POST"])
@permission_classes([IsAuthenticated])
@transaction.atomic
def create_tenant(request):

    if not request.user.is_super_admin:
        return Response(
            {"error": "Permission denied"},
            status=403
        )

    expiry_date = request.data.get("expiry_date") or None
    if expiry_date:
        expiry_date = parse_date(str(expiry_date))
        if not expiry_date:
            return Response({"expiry_date": "Use Gregorian YYYY-MM-DD format."}, status=status.HTTP_400_BAD_REQUEST)

    subscription_price = request.data.get("subscription_price", 0) or 0
    try:
        subscription_price = Decimal(str(subscription_price))
    except (InvalidOperation, TypeError, ValueError):
        return Response({"subscription_price": "Enter a valid subscription price."}, status=status.HTTP_400_BAD_REQUEST)
    if subscription_price < 0:
        return Response({"subscription_price": "Subscription price cannot be negative."}, status=status.HTTP_400_BAD_REQUEST)

    tenant = Tenant.objects.create(
        name=request.data["name"],
        email=request.data.get("email", ""),
        phone=request.data.get("phone", ""),
        address=request.data.get("address", ""),
        subscription_expiry=expiry_date,
        subscription_price=subscription_price,
    )

    from .rbac import seed_missing_permissions

    seed_missing_permissions(tenant, request.user)
    admin_role = Role.objects.get(tenant=tenant, slug="admin")
    admin = User.objects.create_user(
        username=request.data["username"],
        password=request.data["password"],
        tenant=tenant,
        role=admin_role
    )

    return Response({
        "tenant_id": tenant.id,
        "admin_id": admin.id
    })


def super_admin_required(request):
    if not request.user.is_super_admin:
        return Response({"detail": "Only Super Admin users can manage tenant subscriptions."}, status=status.HTTP_403_FORBIDDEN)
    return None


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def tenant_admin_list(request):
    denied = super_admin_required(request)
    if denied:
        return denied
    tenants = Tenant.objects.all().order_by("name")
    return Response(SuperAdminTenantSerializer(tenants, many=True).data)


@api_view(["GET", "PATCH"])
@permission_classes([IsAuthenticated])
def tenant_admin_detail(request, tenant_id):
    denied = super_admin_required(request)
    if denied:
        return denied
    tenant = get_object_or_404(Tenant, id=tenant_id)

    if request.method == "GET":
        return Response(SuperAdminTenantSerializer(tenant).data)

    data = {}
    if "subscription_expiry" in request.data:
        expiry = request.data.get("subscription_expiry")
        if expiry in ("", None):
            data["subscription_expiry"] = None
        else:
            parsed_expiry = parse_date(str(expiry))
            if not parsed_expiry:
                return Response({"subscription_expiry": "Use YYYY-MM-DD format."}, status=status.HTTP_400_BAD_REQUEST)
            data["subscription_expiry"] = parsed_expiry

    requested_status = request.data.get("status")
    if requested_status == "expired":
        expiry = data.get("subscription_expiry", tenant.subscription_expiry)
        if not expiry or expiry >= timezone.localdate():
            data["subscription_expiry"] = timezone.localdate() - timedelta(days=1)
    elif requested_status == "active":
        expiry = data.get("subscription_expiry", tenant.subscription_expiry)
        if not expiry or expiry < timezone.localdate():
            data["subscription_expiry"] = timezone.localdate()

    if "subscription_notes" in request.data:
        data["subscription_notes"] = request.data.get("subscription_notes", "")

    if "subscription_price" in request.data:
        try:
            subscription_price = Decimal(str(request.data.get("subscription_price") or 0))
        except (InvalidOperation, TypeError, ValueError):
            return Response({"subscription_price": "Enter a valid subscription price."}, status=status.HTTP_400_BAD_REQUEST)
        if subscription_price < 0:
            return Response({"subscription_price": "Subscription price cannot be negative."}, status=status.HTTP_400_BAD_REQUEST)
        data["subscription_price"] = subscription_price

    serializer = SuperAdminTenantSerializer(tenant, data=data, partial=True)
    serializer.is_valid(raise_exception=True)
    serializer.save()
    return Response(serializer.data)



class DashboardView(APIView):
    permission_classes = [HasRBACPermission]
    rbac_resource = "dashboard"


    def get(self,request):
        tenant=get_tenant(request)
        today=date.today()
        week_start = today - timedelta(days=7)
        month_start = today - timedelta(days=30)
        year_start = today.replace(month=1, day=1)

        total_students=Students.objects.filter(active_student_q(), tenant=tenant).count()
        total_teachers=Teachers.objects.filter(tenant=tenant).count()
        total_classes=Classes.objects.filter(tenant=tenant).count()
        total_staff=Staff.objects.filter(tenant=tenant).count()
        total_rooms=RoomOfClass.objects.filter(tenant=tenant).count()
        total_earnings=collection_cash_total(tenant=tenant)
        total_fees=Invoice.objects.filter(tenant=tenant).exclude(status=Invoice.Status.CANCELLED).aggregate(
            total=Sum('final_amount')
        )['total'] or 0
        total_expenses = Expenses.objects.filter(
            tenant=tenant
        ).aggregate(total=Sum("amount"))["total"] or 0

        pending_fees=total_fees-total_earnings
        net_balance=total_earnings-total_expenses

        total_attendance = Attendance.objects.filter(is_marked=True,
    tenant=tenant,
    date=today
).count()
        present_today=Attendance.objects.filter(is_marked=True,
            tenant=tenant,
            date=today,
            is_present=True
        ).count()
        absent_today=Attendance.objects.filter(is_marked=True,
            tenant=tenant,
            date=today,
            is_present=False
        ).count()
        attendance_percentage=(
            (present_today/total_attendance)*100
            if total_attendance>0 else 0
        )

        class_distribution=Classes.objects.filter(tenant=tenant).annotate(
            student_count=Count('student')
        ).values('id','name','student_count')


        recent_expenses=Expenses.objects.filter(tenant=tenant).order_by('-date')[:5]

        def attendance_stats(start_date, end_date):
            total = Attendance.objects.filter(is_marked=True,
                tenant=tenant,
                date__range=[start_date, end_date]
            ).count()

            present = Attendance.objects.filter(is_marked=True, tenant=tenant,
                date__range=[start_date, end_date],
                is_present=True
            ).count()

            absent = Attendance.objects.filter(is_marked=True, tenant=tenant,
                date__range=[start_date,end_date],
                is_present=False
            ).count()
            percentage = (present / total * 100) if total > 0 else 0

            return {
                "present": present,
                "absent": absent,
                "percentage": round(percentage, 2)
            }

        attendance={
            "today":attendance_stats(today,today),
            "week":attendance_stats(week_start,today),
            "month":attendance_stats(month_start,today)

        }
        return Response({
            "stats":{
                "students":total_students,
                "teacers":total_teachers,
                "classes":total_classes,
                "staff":total_staff,
                "rooms":total_rooms
            },
            "finance": {
                "total_earnings": total_earnings,
                "total_expenses": total_expenses,
                "pending_fees": pending_fees,
                "net_balance": net_balance,
            },

            "attendance": attendance,
            "class_distribution": list(class_distribution),
            "recent_expenses": [
                {
                    "id": e.id,
                    "name": e.name,
                    "amount": e.amount,
                    "date": e.date
                }
                for e in recent_expenses
            ]
        })


class UserProfileView(APIView):
    permission_classes = [IsAuthenticated]
    def get(self, request):
        return Response(UserSerializer(request.user).data)


class AdmissionView(APIView):
    permission_classes = [HasRBACPermission]
    rbac_resource = "students"

    def post(self, request):
        serializer = AdmissionSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        try:
            student, enrollment = admit_student(tenant=request.user.tenant, created_by=request.user, **serializer.validated_data)
        except ValidationError as exc:
            raise APIValidationError(exc.message_dict if hasattr(exc, "message_dict") else exc.messages)
        return Response(
            {
                "student": StudentsSerializer(student).data,
                "enrollment": EnrollmentSerializer(enrollment).data,
                "enrollments": EnrollmentSerializer(student.enrollments.all(), many=True).data,
            },
            status=status.HTTP_201_CREATED,
        )


class PromotionView(APIView):
    permission_classes = [HasRBACPermission]
    rbac_resource = "students"

    def get_queryset(self, request):
        queryset = PromotionHistory.objects.select_related(
            "student",
            "old_enrollment",
            "new_enrollment",
            "old_class",
            "old_class__course",
            "new_class",
            "new_class__course",
            "promoted_by",
        )
        if not request.user.is_super_admin:
            queryset = queryset.filter(tenant=request.user.tenant)

        student_id = request.query_params.get("student")
        new_class_id = request.query_params.get("new_class")
        start_date = request.query_params.get("start_date")
        end_date = request.query_params.get("end_date")

        if student_id:
            queryset = queryset.filter(student_id=student_id)
        if new_class_id:
            queryset = queryset.filter(new_class_id=new_class_id)
        if start_date:
            queryset = queryset.filter(promotion_date__gte=convert_query_date(start_date, request.user.tenant, "students"))
        if end_date:
            queryset = queryset.filter(promotion_date__lte=convert_query_date(end_date, request.user.tenant, "students"))
        return queryset

    def get(self, request):
        return Response(PromotionHistorySerializer(self.get_queryset(request), many=True).data)

    def post(self, request):
        serializer = PromotionCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            student = get_object_or_404(Students, id=serializer.validated_data["student"], tenant=request.user.tenant)
            new_batch = get_object_or_404(Classes, id=serializer.validated_data["new_batch"], tenant=request.user.tenant)
            new_enrollment, promotion = promote_student(
                student,
                new_batch,
                user=request.user,
                remarks=serializer.validated_data.get("remarks", ""),
                promotion_date=serializer.validated_data.get("promotion_date"),
                source_enrollment=serializer.validated_data.get("source_enrollment"),
            )
        except ValidationError as exc:
            return Response(exc.message_dict if hasattr(exc, "message_dict") else {"detail": exc.messages}, status=status.HTTP_400_BAD_REQUEST)

        return Response(
            {
                "message": "Student promoted successfully",
                "new_enrollment": EnrollmentSerializer(new_enrollment).data,
                "promotion": PromotionHistorySerializer(promotion).data,
            },
            status=status.HTTP_201_CREATED,
        )

# Create your views here.
@api_view(['GET','POST'])

@permission_classes([IsAuthenticated])
def studentsApi(request):
    denied = method_permission("students", request)
    if denied:
        return denied
    if request.method=='GET':
        zero = Value(Decimal("0.00"), output_field=DecimalField(max_digits=12, decimal_places=2))
        # Aggregate the invoice join once rather than executing four correlated
        # invoice subqueries for every student. Enrollment filters below use EXISTS
        # so they cannot multiply these invoice totals.
        invoice_filter = Q(invoices__tenant=request.user.tenant) & ~Q(invoices__status=Invoice.Status.CANCELLED)
        students = Students.objects.filter(tenant=get_tenant(request)).annotate(
            billing_total=Coalesce(Sum("invoices__final_amount", filter=invoice_filter), zero),
            billing_paid=Coalesce(Sum("invoices__paid_amount", filter=invoice_filter), zero),
            billing_outstanding=Coalesce(Sum("invoices__balance", filter=invoice_filter), zero),
            billing_invoice_count=Count("invoices", filter=invoice_filter),
        )

        batch = request.query_params.get("batch")
        course = request.query_params.get("course")
        enrollment_start = request.query_params.get("enrollment_start")
        enrollment_end = request.query_params.get("enrollment_end")
        student_status = request.query_params.get("status")
        archived = request.query_params.get("archived")
        payment_status = request.query_params.get("payment_status")
        remaining_fee = request.query_params.get("remaining_fee")
        min_outstanding = request.query_params.get("min_outstanding")
        max_outstanding = request.query_params.get("max_outstanding")

        matching_enrollments = Enrollment.objects.filter(active_enrollment_q(), student_id=OuterRef("pk"), tenant=request.user.tenant)
        if batch:
            matching_enrollments = matching_enrollments.filter(batch_id=batch)
        if course:
            matching_enrollments = matching_enrollments.filter(course_id=course)
        if enrollment_start:
            matching_enrollments = matching_enrollments.filter(enrollment_date__gte=convert_query_date(enrollment_start, request.user.tenant, "students"))
        if enrollment_end:
            matching_enrollments = matching_enrollments.filter(enrollment_date__lte=convert_query_date(enrollment_end, request.user.tenant, "students"))
        if batch or course or enrollment_start or enrollment_end:
            students = students.filter(Exists(matching_enrollments))
        if student_status == "active":
            students = students.filter(is_active=True)
        elif student_status == "inactive":
            students = students.filter(is_active=False)
        if archived == "active":
            students = students.filter(is_archived=False)
        elif archived == "archived":
            students = students.filter(is_archived=True)
        if remaining_fee == "has_remaining":
            students = students.filter(billing_outstanding__gt=0)
        elif remaining_fee == "no_remaining":
            students = students.filter(billing_outstanding__lte=0)
        if payment_status == "paid":
            students = students.filter(billing_invoice_count__gt=0, billing_outstanding__lte=0, billing_paid__gt=0)
        elif payment_status == "partial":
            students = students.filter(billing_paid__gt=0, billing_outstanding__gt=0)
        elif payment_status == "unpaid":
            students = students.filter(billing_paid__lte=0, billing_outstanding__gt=0)
        elif payment_status == "no_invoice":
            students = students.filter(billing_invoice_count=0)
        if min_outstanding:
            students = students.filter(billing_outstanding__gte=min_outstanding)
        if max_outstanding:
            students = students.filter(billing_outstanding__lte=max_outstanding)

        active_enrollments = Enrollment.objects.filter(
            active_enrollment_q()
        ).select_related(
            "course",
            "batch",
        ).only(
            "id",
            "student_id",
            "course_id",
            "batch_id",
            "status",
            "enrollment_date",
            "course__name",
            "batch__name",
        )
        students = students.select_related("user").prefetch_related(
            Prefetch("enrollments", queryset=active_enrollments, to_attr="active_enrollments")
        ).distinct().order_by("name")
        serializer=StudentsListSerializer(students,many=True)
        return Response(serializer.data)

    if request.method=='POST':
        print(request.data)
        serializer=StudentsSerializer(data=request.data)
        if serializer.is_valid():
            student=serializer.save(tenant=get_tenant(request))
            return Response(StudentsSerializer(student).data, status=201)
        print(serializer.errors)
        return Response(serializer.errors,status=400)
@permission_classes([IsAuthenticated])
class studentDetailsView(RetrieveUpdateDestroyAPIView):
    permission_classes = [HasRBACPermission]
    rbac_resource = "students"
    def get_queryset(self):
        queryset = Students.objects.filter(
            tenant=self.request.user.tenant
        )
        queryset = student_detail_queryset(queryset)
        if is_teacher_user(self.request.user):
            queryset = queryset.filter(enrollments__batch__teachers=self.request.user.teacher_profile).distinct()
        return queryset
    serializer_class=StudentsSerializer
    lookup_field='id'

    def update(self, request, *args, **kwargs):
        student = self.get_object()
        payment = request.data.get('payment', None)


        if payment is not None:
            try:
                payment = Decimal(str(payment))
            except ValueError:
                return Response({"error": "Invalid payment amount"}, status=status.HTTP_400_BAD_REQUEST)

            if payment <= 0:
                return Response({"error": "Payment must be positive"}, status=status.HTTP_400_BAD_REQUEST)


            return Response({"error": "Student payments are no longer recorded on Student. Record payment against an invoice."}, status=status.HTTP_400_BAD_REQUEST)

        # ✅ If it's a normal update (PUT/PATCH of other fields)
        return super().update(request, *args, **kwargs)
    def destroy(self, request, *args, **kwargs):
        student = self.get_object()
        student.archive()
        for name in ("current_enrollment_rows", "previous_enrollment_rows"):
            student.__dict__.pop(name, None)
        student.user.is_active = False
        student.user.is_deactivated = True
        student.user.save(update_fields=["is_active", "is_deactivated"])
        return Response(StudentsSerializer(student).data, status=status.HTTP_200_OK)

@permission_classes([IsAuthenticated])
class classDetailsView(RetrieveUpdateDestroyAPIView):
    permission_classes = [HasRBACPermission]
    rbac_resource = "batches"
    def get_queryset(self):
        queryset = batch_queryset(Classes.objects.filter(
            tenant=self.request.user.tenant
        ))
        if is_teacher_user(self.request.user):
            queryset = queryset.filter(teachers=self.request.user.teacher_profile)
        return queryset
    serializer_class=ClassesSerializer
    lookup_field='id'

    def update(self, request, *args, **kwargs):
        print("patch data",request.data)
        return super().update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        batch = self.get_object()
        batch.archive()
        return Response(ClassesSerializer(batch, context={"request": request}).data, status=status.HTTP_200_OK)
@permission_classes([IsAuthenticated])
class teacherDetailsView(RetrieveUpdateDestroyAPIView):
    permission_classes = [HasRBACPermission]
    rbac_resource = "teachers"
    def get_queryset(self):
        return teacher_queryset().filter(tenant=self.request.user.tenant)
    serializer_class=TeachersSerializer
    lookup_field='id'

    def destroy(self, request, *args, **kwargs):
        teacher = self.get_object()
        teacher.archive()
        teacher.user.is_active = False
        teacher.user.is_deactivated = True
        teacher.user.save(update_fields=["is_active", "is_deactivated"])
        return Response(TeachersSerializer(teacher, context={"request": request}).data, status=status.HTTP_200_OK)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def student_lifecycle(request, id, action_name):
    denied = require_permission(request.user, "students.update")
    if denied:
        return denied
    student = get_object_or_404(Students, id=id, tenant=request.user.tenant)
    if action_name == "archive":
        student.archive()
        for name in ("current_enrollment_rows", "previous_enrollment_rows"):
            student.__dict__.pop(name, None)
        student.user.is_active = False
        student.user.is_deactivated = True
    elif action_name == "restore":
        student.restore()
        student.user.is_active = True
        student.user.is_deactivated = False
    elif action_name == "deactivate":
        student.is_active = False
        student.user.is_active = False
        student.user.is_deactivated = True
        student.save(update_fields=["is_active"])
    else:
        return Response({"detail": "Invalid action."}, status=status.HTTP_400_BAD_REQUEST)
    student.user.save(update_fields=["is_active", "is_deactivated"])
    return Response(StudentsSerializer(student).data)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def teacher_lifecycle(request, id, action_name):
    denied = require_permission(request.user, "teachers.update")
    if denied:
        return denied
    teacher = get_object_or_404(Teachers, id=id, tenant=request.user.tenant)
    if action_name == "archive":
        teacher.archive()
        teacher.user.is_active = False
        teacher.user.is_deactivated = True
    elif action_name == "restore":
        teacher.restore()
        teacher.user.is_active = True
        teacher.user.is_deactivated = False
    elif action_name == "deactivate":
        teacher.is_active = False
        teacher.user.is_active = False
        teacher.user.is_deactivated = True
        teacher.save(update_fields=["is_active"])
    else:
        return Response({"detail": "Invalid action."}, status=status.HTTP_400_BAD_REQUEST)
    teacher.user.save(update_fields=["is_active", "is_deactivated"])
    return Response(TeachersSerializer(teacher, context={"request": request}).data)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def batch_lifecycle(request, id, action_name):
    denied = require_permission(request.user, "batches.update")
    if denied:
        return denied
    batch = get_object_or_404(Classes, id=id, tenant=request.user.tenant)
    if action_name == "archive":
        batch.archive()
    elif action_name == "restore":
        batch.restore()
    elif action_name == "deactivate":
        batch.is_active = False
        batch.save(update_fields=["is_active"])
    elif action_name == "activate":
        batch.is_active = True
        batch.save(update_fields=["is_active"])
    else:
        return Response({"detail": "Invalid action."}, status=status.HTTP_400_BAD_REQUEST)
    return Response(ClassesSerializer(batch, context={"request": request}).data)



@api_view(['GET','POST'])
@permission_classes([IsAuthenticated])
def teachersApi(request):
    denied = method_permission("teachers", request)
    if denied:
        return denied
    if request.method=='GET':
        teachers = teacher_queryset().filter(tenant=request.user.tenant)
        serializer=TeachersSerializer(teachers,many=True,context={"request": request})
        return Response(serializer.data)

    if request.method=='POST':
        serializer=TeachersSerializer(data=request.data,context={"request": request})
        if serializer.is_valid():
            serializer.save(
    tenant=request.user.tenant
)
            return Response(TeachersSerializer(serializer.instance, context={"request": request}).data, status=201)
        print(serializer.errors)
        return Response(serializer.errors,status=400)




@api_view(['GET','POST'])
@permission_classes([IsAuthenticated])
def classApi(request):
    denied = method_permission("batches", request)
    if denied:
        return denied
    if request.method=='GET':
        summary = request.query_params.get("summary") in ["1", "true", "yes"]
        active_only = request.query_params.get("active_only") in ["1", "true", "yes"]
        classes = Classes.objects.filter(
    tenant=request.user.tenant
).select_related(
    "roomOfClass",
    "course"
)
        if active_only:
            classes = classes.filter(is_active=True, is_archived=False)
        if not summary:
            classes = batch_queryset(classes)
        else:
            classes = classes.prefetch_related("teachers").annotate(
                active_student_count=Count(
                    "enrollments",
                    filter=active_enrollment_q("enrollments"),
                    distinct=True,
                ),
                teachers_total=Count("teachers", distinct=True),
            )
        if is_teacher_user(request.user):
            classes = classes.filter(teachers=request.user.teacher_profile)
        serializer_class = ClassesListSerializer if summary else ClassesSerializer
        serializer=serializer_class(classes,many=True,context={"request": request})
        return Response(serializer.data)
    if request.method=='POST':
        serializer=ClassesSerializer(data=request.data,context={"request": request})
        if serializer.is_valid():
            try:
                batch = serializer.save(tenant=request.user.tenant)
                return Response(ClassesSerializer(batch, context={"request": request}).data, status=status.HTTP_201_CREATED)
            except ValidationError as e:
                return Response({"error": e.message_dict if hasattr(e, 'message_dict') else str(e)},status=status.HTTP_400_BAD_REQUEST)
        print(serializer.errors)
        return Response(serializer.errors,status=400)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
@transaction.atomic
def Mark_attendance_view(request,class_id):
    denied = require_permission(request.user, "attendance.mark")
    if denied:
        return denied
    attendance_data=request.data.get('attendance')
    if not isinstance(attendance_data, list) or not attendance_data or any(not isinstance(row, dict) for row in attendance_data):
        return Response({"detail": "Supply a non-empty attendance list."}, status=400)
    try:
        attendance_date = convert_query_date(request.data.get("date"), request.user.tenant, "attendance") or timezone.localdate()
    except (TypeError, ValueError, ValidationError):
        return Response({"detail": "Supply a valid attendance date."}, status=400)
    payload = AttendanceMarkSerializer(data={"records": [{**row, "id": row.get("student_id"), "status": row.get("status") or ("present" if row.get("is_present") else "absent")} for row in attendance_data]})
    payload.is_valid(raise_exception=True)

    try:
        tenant = get_tenant(request)

        class_instance = get_object_or_404(
            Classes,
            id=class_id,
            tenant=tenant
        )
        if not user_can_access_class(request.user, class_instance):
            return Response({"detail": "You do not have permission to perform this action."}, status=status.HTTP_403_FORBIDDEN)
    except Classes.DoesNotExist:
        return Response({'error':'Could not find the class'},status=status.HTTP_404_NOT_FOUND)

    session = AttendanceSession.objects.select_for_update().filter(tenant=tenant, batch=class_instance, date=attendance_date).first()
    if (session and session.status == AttendanceSession.Status.LOCKED) or Attendance.objects.filter(tenant=tenant, class_fk=class_instance, date=attendance_date, is_locked=True).exists():
        return Response({"detail": "Attendance session is locked."}, status=400)
    for record in payload.validated_data["records"]:
        status_value = record.get("status") or (Attendance.Status.PRESENT if record.get('is_present',False) else Attendance.Status.ABSENT)
        is_present=status_value in [Attendance.Status.PRESENT, Attendance.Status.LATE]
        enrollment = Enrollment.objects.filter(
            active_enrollment_q(),
            tenant=tenant,
            student_id=record["id"],
            batch=class_instance,
        ).select_related("student", "course").first()
        if not enrollment:
            continue
        student = enrollment.student
        # Use (student, date) as the lookup to respect the model's unique_together
        # and set class_fk and is_present in defaults. This avoids IntegrityError
        # when a record for the same student+date exists but with a different class_fk.
        Attendance.objects.update_or_create(
            student=student,
            date=attendance_date,
            class_fk=class_instance,
            defaults={
                'tenant': tenant,
                'course': enrollment.course if enrollment else class_instance.course,
                'enrollment': enrollment,
                'is_present': is_present,
                'status': status_value,
                **{field: record[field] for field in ['remarks', 'reason_for_absence', 'check_in_time', 'check_out_time'] if field in record},
                'marked_by': request.user,
                'is_marked': True,
                'approved_by': None,
            }
        )
    if session:
        session.status = AttendanceSession.Status.OPEN if session.records.filter(is_marked=False).exists() else AttendanceSession.Status.SUBMITTED
        session.approved_by = None
        session.approved_at = None
        session.save(update_fields=["status", "approved_by", "approved_at", "updated_at"])
        session.records.update(approved_by=None)
    return Response({'message':'Attendance Marked Successfully!'})


class AttendanceSessionPagination(PageNumberPagination):
    page_size = 10
    page_size_query_param = "page_size"
    max_page_size = 50


class AttendanceSessionViewSet(viewsets.ModelViewSet):
    permission_classes = [HasRBACPermission]
    rbac_resource = "attendance"
    serializer_class = AttendanceSessionSerializer
    pagination_class = AttendanceSessionPagination

    def get_serializer_class(self):
        return AttendanceSessionListSerializer if self.action == "list" else AttendanceSessionSerializer

    def get_record_queryset(self):
        return Attendance.objects.filter(active_student_q("student")).select_related("student").only(
            "id", "session_id", "student_id", "student__name", "student__f_name",
            "student__student_number", "student__enrollment_date", "date", "status",
            "is_present", "is_marked", "check_in_time", "check_out_time", "remarks",
            "reason_for_absence", "is_locked",
        ).order_by("student__name", "id")

    def get_session_for_response(self, session):
        return AttendanceSession.objects.filter(tenant=self.request.user.tenant, id=session.id).select_related(
            "batch", "course", "teacher",
        ).prefetch_related(Prefetch("records", queryset=self.get_record_queryset())).get()

    def get_queryset(self):
        user = self.request.user
        queryset = AttendanceSession.objects.filter(tenant=user.tenant).select_related("batch", "course", "teacher")
        if user.role_id and user.role.slug == "student":
            return queryset.none()
        if is_teacher_user(user):
            queryset = queryset.filter(batch__teachers=user.teacher_profile)
        for param in ("batch", "course", "teacher"):
            if self.request.query_params.get(param):
                queryset = queryset.filter(**{param + "_id": self.request.query_params[param]})
        for param, lookup in [("start_date", "date__gte"), ("end_date", "date__lte")]:
            if self.request.query_params.get(param):
                queryset = queryset.filter(**{lookup: convert_query_date(self.request.query_params[param], user.tenant, "attendance")})
        if self.action == "list":
            active = active_student_q("records__student")
            marked = active & Q(records__is_marked=True)
            queryset = queryset.annotate(
                total_count=Count("records", filter=active, distinct=True),
                unmarked_count=Count("records", filter=active & Q(records__is_marked=False), distinct=True),
                present_count=Count("records", filter=marked & Q(records__status=Attendance.Status.PRESENT), distinct=True),
                absent_count=Count("records", filter=marked & Q(records__status=Attendance.Status.ABSENT), distinct=True),
                late_count=Count("records", filter=marked & Q(records__status=Attendance.Status.LATE), distinct=True),
                excused_count=Count("records", filter=marked & Q(records__status=Attendance.Status.EXCUSED), distinct=True),
                leave_count=Count("records", filter=marked & Q(records__status__in=[Attendance.Status.EXCUSED, Attendance.Status.SICK_LEAVE]), distinct=True),
            )
        else:
            queryset = queryset.prefetch_related(Prefetch("records", queryset=self.get_record_queryset()))
        return queryset.order_by("-date", "-created_at", "-id")

    def perform_create(self, serializer):
        batch = serializer.validated_data["batch"]
        if batch.tenant_id != self.request.user.tenant_id or not user_can_access_class(self.request.user, batch):
            raise PermissionDenied("You are not assigned to this class.")
        teacher = self.request.user.teacher_profile if is_teacher_user(self.request.user) else serializer.validated_data.get("teacher")
        if teacher and teacher.tenant_id != self.request.user.tenant_id:
            raise PermissionDenied("Teacher belongs to another institution.")
        serializer.save(tenant=self.request.user.tenant, course=batch.course, teacher=teacher, created_by=self.request.user)

    def perform_update(self, serializer):
        raise APIValidationError("Use the register actions to update attendance sessions.")

    def perform_destroy(self, instance):
        if instance.records.filter(is_marked=True).exists() or instance.status in [AttendanceSession.Status.APPROVED, AttendanceSession.Status.LOCKED]:
            raise APIValidationError("A register containing saved attendance cannot be deleted.")
        instance.delete()

    @action(detail=False, methods=["get"], url_path="workspace-options")
    def workspace_options(self, request):
        if request.user.role_id and request.user.role.slug == "student":
            raise PermissionDenied("Student accounts cannot open attendance registers.")
        batches = Classes.objects.filter(tenant=request.user.tenant, is_active=True, is_archived=False).select_related("course").order_by("name")
        teachers = Teachers.objects.filter(tenant=request.user.tenant, is_active=True, is_archived=False).order_by("full_name")
        if is_teacher_user(request.user):
            batches = batches.filter(teachers=request.user.teacher_profile)
            teachers = teachers.filter(pk=request.user.teacher_profile.pk)
        return Response({
            "batches": [{"id": row.id, "name": row.name, "course_name": row.course.name if row.course_id else ""} for row in batches],
            "teachers": [{"id": row.id, "full_name": row.full_name} for row in teachers],
        })

    @action(detail=False, methods=["post"])
    @transaction.atomic
    def open(self, request):
        if request.user.role_id and request.user.role.slug == "student":
            raise PermissionDenied("Student accounts cannot open attendance registers.")
        batch = get_object_or_404(Classes, id=request.data.get("batch"), tenant=request.user.tenant, is_active=True, is_archived=False)
        if not user_can_access_class(request.user, batch):
            raise PermissionDenied("You are not assigned to this class.")
        teacher = request.user.teacher_profile if is_teacher_user(request.user) else None
        if request.data.get("teacher") and not teacher:
            teacher = get_object_or_404(Teachers, id=request.data["teacher"], tenant=request.user.tenant)
        try:
            session_date = convert_query_date(request.data.get("date"), request.user.tenant, "attendance") or timezone.localdate()
        except (TypeError, ValueError, ValidationError) as exc:
            raise APIValidationError({"date": str(exc)})
        topic = request.data.get("session_topic", "") or ""
        if len(topic) > 200:
            raise APIValidationError({"session_topic": "Use 200 characters or fewer."})
        session, created = AttendanceSession.objects.get_or_create(
            tenant=request.user.tenant, batch=batch, date=session_date,
            defaults={"course": batch.course, "teacher": teacher, "start_time": batch.start_time,
                      "end_time": batch.end_time, "session_topic": topic, "created_by": request.user},
        )
        session = AttendanceSession.objects.select_for_update().get(pk=session.pk)
        # Resuming a register must never reset marks, approval, or lock state.
        if session.status not in [AttendanceSession.Status.APPROVED, AttendanceSession.Status.LOCKED]:
            enrollments = Enrollment.objects.filter(active_enrollment_q(), tenant=request.user.tenant, batch=batch).select_related("student", "course")
            for enrollment in enrollments:
                record, _ = Attendance.objects.get_or_create(
                    tenant=request.user.tenant, student=enrollment.student, date=session.date, class_fk=batch,
                    defaults={"session": session, "enrollment": enrollment, "course": enrollment.course,
                              "teacher": session.teacher, "status": Attendance.Status.ABSENT, "is_marked": False},
                )
                if record.session_id is None:
                    record.session = session
                    record.save(update_fields=["session", "updated_at"])
        return Response(self.get_serializer(self.get_session_for_response(session)).data, status=201 if created else 200)

    def locked_session(self):
        visible = self.get_object()
        return AttendanceSession.objects.select_for_update().get(pk=visible.pk)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def mark(self, request, pk=None):
        session = self.locked_session()
        if session.status == AttendanceSession.Status.LOCKED:
            raise APIValidationError("Attendance session is locked.")
        payload = AttendanceMarkSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        rows = payload.validated_data["records"]
        records = {row.pk: row for row in session.records.filter(active_student_q("student"), tenant=request.user.tenant).select_for_update()}
        if any(row["id"] not in records for row in rows):
            raise APIValidationError("One or more students do not belong to this register. Reopen it and try again.")
        if any(records[row["id"]].is_locked for row in rows):
            raise APIValidationError("One or more attendance records are locked.")
        for row in rows:
            record = records[row["id"]]
            for field in ["status", "check_in_time", "check_out_time", "remarks", "reason_for_absence"]:
                if field in row:
                    setattr(record, field, row[field])
            record.is_present = record.status in [Attendance.Status.PRESENT, Attendance.Status.LATE]
            record.is_marked = True
            record.marked_by = request.user
            record.approved_by = None
            record.save()
        session.status = AttendanceSession.Status.SUBMITTED if all(row.is_marked for row in records.values()) else AttendanceSession.Status.OPEN
        session.approved_by = None
        session.approved_at = None
        session.save(update_fields=["status", "approved_by", "approved_at", "updated_at"])
        session.records.update(approved_by=None)
        return Response(self.get_serializer(self.get_session_for_response(session)).data)

    def require_complete(self, session):
        records = session.records.filter(active_student_q("student"))
        if not records.exists() or records.filter(is_marked=False).exists():
            raise APIValidationError("Mark and save every student before approving or locking this register.")

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def approve(self, request, pk=None):
        session = self.locked_session()
        if session.status == AttendanceSession.Status.LOCKED:
            raise APIValidationError("Attendance session is locked.")
        self.require_complete(session)
        session.status = AttendanceSession.Status.APPROVED
        session.approved_by = request.user
        session.approved_at = timezone.now()
        session.save(update_fields=["status", "approved_by", "approved_at", "updated_at"])
        session.records.update(approved_by=request.user)
        return Response(self.get_serializer(self.get_session_for_response(session)).data)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def lock(self, request, pk=None):
        session = self.locked_session()
        self.require_complete(session)
        session.status = AttendanceSession.Status.LOCKED
        session.save(update_fields=["status", "updated_at"])
        session.records.update(is_locked=True)
        return Response(self.get_serializer(self.get_session_for_response(session)).data)

    @action(detail=False, methods=["get"])
    def dashboard(self, request):
        queryset = Attendance.objects.filter(active_student_q("student"), tenant=request.user.tenant, date=timezone.localdate(), is_marked=True)
        if is_teacher_user(request.user):
            queryset = queryset.filter(class_fk__teachers=request.user.teacher_profile)
        elif request.user.role_id and request.user.role.slug == "student":
            queryset = queryset.filter(student__user=request.user)
        total = queryset.exclude(status=Attendance.Status.HOLIDAY).count()
        counts = {key: queryset.filter(status=key).count() for key in ["present", "absent", "late"]}
        return Response({"today_total": total, **counts,
                         "leave": queryset.filter(status__in=[Attendance.Status.EXCUSED, Attendance.Status.SICK_LEAVE]).count(),
                         "percentage": round((counts["present"] + counts["late"]) / total * 100, 2) if total else 0,
                         "low_attendance_students": self.low_attendance_students(request)})

    def low_attendance_students(self, request):
        students = Students.objects.filter(active_student_q(), tenant=request.user.tenant)
        if is_teacher_user(request.user):
            students = students.filter(enrollments__batch__teachers=request.user.teacher_profile).distinct()
        elif request.user.role_id and request.user.role.slug == "student":
            students = students.filter(user=request.user)
        students = students.annotate(
            total_attendance=Count("attendances", filter=Q(attendances__is_marked=True), distinct=True),
            present_attendance=Count("attendances", filter=Q(attendances__is_marked=True, attendances__status__in=[Attendance.Status.PRESENT, Attendance.Status.LATE]), distinct=True),
        ).filter(total_attendance__gt=0).order_by("name")
        return [{"id": row.pk, "name": row.name, "student_number": row.formatted_student_number,
                 "percentage": round(row.present_attendance / row.total_attendance * 100, 2)}
                for row in students if row.present_attendance / row.total_attendance < .75][:20]


class AttendanceRecordViewSet(viewsets.ModelViewSet):
    permission_classes = [HasRBACPermission]
    rbac_resource = "attendance"
    serializer_class = AttendanceSerializer

    def get_serializer_class(self):
        if self.action in ["list", "report"]:
            return AttendanceRecordListSerializer
        return AttendanceSerializer

    def get_queryset(self):
        queryset = Attendance.objects.filter(active_student_q("student"), tenant=self.request.user.tenant).select_related("student", "enrollment", "course", "class_fk", "teacher", "marked_by")
        if is_teacher_user(self.request.user):
            queryset = queryset.filter(class_fk__teachers=self.request.user.teacher_profile)
        for param, field in [("student", "student_id"), ("batch", "class_fk_id"), ("course", "course_id"), ("teacher", "teacher_id"), ("session", "session_id")]:
            value = self.request.query_params.get(param)
            if value:
                queryset = queryset.filter(**{field: value})
        start_date = self.request.query_params.get("start_date")
        end_date = self.request.query_params.get("end_date")
        if start_date:
            queryset = queryset.filter(date__gte=convert_query_date(start_date, self.request.user.tenant, "attendance"))
        if end_date:
            queryset = queryset.filter(date__lte=convert_query_date(end_date, self.request.user.tenant, "attendance"))
        return queryset

    def perform_create(self, serializer):
        raise APIValidationError("Open a register and use its mark action to record attendance.")

    def perform_update(self, serializer):
        raise APIValidationError("Use the register to update saved attendance.")

    def perform_destroy(self, instance):
        raise APIValidationError("Saved attendance records cannot be deleted individually.")

    @action(detail=False, methods=["get"])
    def report(self, request):
        queryset = self.get_queryset().filter(is_marked=True)
        counts = queryset.aggregate(
            total=Count("pk", filter=~Q(status=Attendance.Status.HOLIDAY)),
            present=Count("pk", filter=Q(status=Attendance.Status.PRESENT)),
            absent=Count("pk", filter=Q(status=Attendance.Status.ABSENT)),
            late=Count("pk", filter=Q(status=Attendance.Status.LATE)),
            leave=Count("pk", filter=Q(status__in=[Attendance.Status.EXCUSED, Attendance.Status.SICK_LEAVE])),
        )
        total, present, absent, late, leave = (counts[key] for key in ("total", "present", "absent", "late", "leave"))
        return Response({
            "total": total,
            "present": present,
            "absent": absent,
            "late": late,
            "leave": leave,
            "percentage": round(((present + late) / total) * 100, 2) if total else 0,
            "records": self.get_serializer(queryset[:500], many=True).data,
        })

class StudentByClassView(APIView):
    permission_classes = [HasRBACPermission]
    rbac_resource = "students"

    def get(self,request,class_id):
        batch = get_object_or_404(Classes, id=class_id, tenant=request.user.tenant)
        if not user_can_access_class(request.user, batch):
            return Response({"detail": "You do not have permission to access this class."}, status=status.HTTP_403_FORBIDDEN)
        summary = request.query_params.get("summary") in ["1", "true", "yes"]
        students = Students.objects.filter(
    active_student_q(),
    tenant=request.user.tenant,
    enrollments__batch_id=class_id,
    enrollments__status=Enrollment.Status.ACTIVE,
    enrollments__is_archived=False,
).select_related("user")
        if summary:
            students = students.prefetch_related(Prefetch(
                "enrollments", queryset=Enrollment.objects.filter(active_enrollment_q()).select_related("course", "batch"), to_attr="active_enrollments"
            ))
            mark_filter = Q(marks__enrollment__batch=batch)
            if not Classes.objects.filter(tenant=batch.tenant, name=batch.name).exclude(pk=batch.pk).exists():
                mark_filter |= Q(marks__enrollment__isnull=True, marks__className=batch.name)
            students = students.annotate(
            attendance_count=Count(
                "attendances",
                filter=Q(attendances__class_fk=batch, attendances__is_marked=True) & ~Q(attendances__status=Attendance.Status.HOLIDAY),
                distinct=True,
            ),
            attended_count=Count(
                "attendances",
                filter=Q(attendances__class_fk=batch, attendances__is_marked=True) & Q(attendances__status__in=[
                    Attendance.Status.PRESENT,
                    Attendance.Status.LATE,
                    Attendance.Status.EXCUSED,
                ]),
                distinct=True,
            ),
            performance_average=Avg("marks__marks_obtained", filter=mark_filter),
        )
            serializer_class = StudentsListSerializer
        else:
            students = student_detail_queryset(students)
            serializer_class = StudentsSerializer
        students = students.distinct().order_by("name")
        serializer=serializer_class(students,many=True)
        return Response(serializer.data)

@api_view(['GET','POST'])
@permission_classes([IsAuthenticated])
@parser_classes([MultiPartParser,FormParser])
def eventsApi(request):
    if request.method != "GET" or not is_teacher_user(request.user):
        denied = require_permission(request.user, "dashboard.view")
        if denied:
            return denied
    if request.method=='GET':
        events = Events.objects.filter(
    tenant=request.user.tenant
)
        serializer=EventSerializer(events,many=True)
        return Response(serializer.data)
    if request.method=='POST':
        serializer=EventSerializer(data=request.data)
        if serializer.is_valid():
            serializer.save(tenant=request.user.tenant)
            return Response({'message':'Event added successfully'})
        print(serializer.errors)
        return Response(serializer.errors,status=400)

@api_view(['GET','POST'])
@parser_classes([MultiPartParser,FormParser])
def staffApi(request):
    denied = method_permission("staff", request)
    if denied:
        return denied
    if request.method == "GET":
        staff = Staff.objects.filter(tenant=request.user.tenant).select_related("user__role").order_by("name", "id")
        return Response(StaffSerializer(staff, many=True, context={"request": request}).data)

    serializer = StaffSerializer(data=request.data, context={"request": request})
    serializer.is_valid(raise_exception=True)
    serializer.save()
    return Response(serializer.data, status=status.HTTP_201_CREATED)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def staffAccountOptions(request):
    denied = require_permission(request.user, "staff.view")
    if denied:
        return denied
    if not any(can(request.user, code) for code in ("users.create", "users.update", "users.assign_role")):
        raise PermissionDenied("User account access is required to view account roles.")
    roles = Role.objects.filter(tenant=request.user.tenant, is_active=True, is_archived=False).exclude(
        slug__in=["super-admin", "super_admin", "teacher", "student"])
    return Response(list(roles.order_by("name").values("id", "name")))

@api_view(['GET','PUT','DELETE'])
@permission_classes([IsAuthenticated])
@parser_classes([MultiPartParser,FormParser])
def eventDetail(request,id):
    denied = require_permission(request.user, "dashboard.view")
    if denied:
        return denied
    event = get_object_or_404(
    Events,
    pk=id,
    tenant=request.user.tenant
)
    if request.method=='GET':
        serialiezer=EventSerializer(event)
        return Response(serialiezer.data)
    elif request.method=='PUT':
        serialiezer=EventSerializer(event,data=request.data,partial=True)
        if serialiezer.is_valid():
            serialiezer.save()
            return Response(serialiezer.data)
        return Response(serialiezer.errors)
    elif request.method=='DELETE':
        event.delete()
        return Response()

@api_view(['GET','PUT','DELETE'])
@parser_classes([MultiPartParser,FormParser])
def staffDetailsView(request,id):
    denied = method_permission("staff", request)
    if denied:
        return denied
    staff = get_object_or_404(Staff.objects.select_related("user__role"), pk=id, tenant=request.user.tenant)
    if request.method == "GET":
        return Response(StaffSerializer(staff, context={"request": request}).data)
    if request.method == "PUT":
        serializer = StaffSerializer(staff, data=request.data, partial=True, context={"request": request})
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(serializer.data)
    delete_staff(actor=request.user, staff=staff)
    return Response(status=status.HTTP_204_NO_CONTENT)

class SchoolTotalEarnings(APIView):
    permission_classes = [HasRBACPermission]
    rbac_resource = "fees"

    def get(self,request):
        total_earnings=collection_cash_total(tenant=request.user.tenant)
        return Response({'total_earnings':total_earnings})

@api_view(['GET','POST'])
@permission_classes([IsAuthenticated])
def expensesApi(request):
    denied = method_permission("expenses", request)
    if denied:
        return denied
    if request.method=='GET':
        expenses = Expenses.objects.filter(tenant=request.user.tenant).select_related("category", "created_by", "approved_by")
        search = request.query_params.get("search")
        category = request.query_params.get("category")
        start_date = request.query_params.get("start_date")
        end_date = request.query_params.get("end_date")
        min_amount = request.query_params.get("min_amount")
        max_amount = request.query_params.get("max_amount")
        created_by = request.query_params.get("created_by")
        if search:
            expenses = expenses.filter(Q(title__icontains=search) | Q(name__icontains=search) | Q(expense_number__icontains=search) | Q(description__icontains=search))
        if category:
            expenses = expenses.filter(category_id=category)
        if start_date:
            expenses = expenses.filter(expense_date__gte=convert_query_date(start_date, request.user.tenant, "fees"))
        if end_date:
            expenses = expenses.filter(expense_date__lte=convert_query_date(end_date, request.user.tenant, "fees"))
        if min_amount:
            expenses = expenses.filter(amount__gte=min_amount)
        if max_amount:
            expenses = expenses.filter(amount__lte=max_amount)
        if created_by:
            expenses = expenses.filter(created_by_id=created_by)
        serializer=ExpensesSerializer(expenses,many=True)
        return Response(serializer.data)
    if request.method=='POST':
        serializer=ExpensesSerializer(data=request.data)
        if serializer.is_valid():
            expense = serializer.save(tenant=request.user.tenant, created_by=request.user)
            return Response(ExpensesSerializer(expense).data, status=status.HTTP_201_CREATED)

        print(serializer.errors)
        return Response(serializer.errors,status=400)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def expense_dashboard(request):
    denied = require_permission(request.user, "expenses.view")
    if denied:
        return denied
    tenant = request.user.tenant
    today = timezone.localdate()
    month_start = today.replace(day=1)
    year_start = today.replace(month=1, day=1)
    expenses = Expenses.objects.filter(tenant=tenant, is_archived=False)
    total = expenses.aggregate(total=Sum("amount"))["total"] or 0
    count = expenses.count()
    monthly_trend = expenses.filter(expense_date__year=today.year).values("expense_date__month").annotate(total=Sum("amount")).order_by("expense_date__month")
    category_totals = expenses.values("category__name").annotate(total=Sum("amount")).order_by("-total")[:12]
    return Response({
        "today_expenses": expenses.filter(expense_date=today).aggregate(total=Sum("amount"))["total"] or 0,
        "month_expenses": expenses.filter(expense_date__gte=month_start).aggregate(total=Sum("amount"))["total"] or 0,
        "year_expenses": expenses.filter(expense_date__gte=year_start).aggregate(total=Sum("amount"))["total"] or 0,
        "total_expenses": total,
        "average_expense": round(total / count, 2) if count else 0,
        "highest_expense": expenses.aggregate(max_amount=Max("amount"))["max_amount"] or 0,
        "monthly_trend": list(monthly_trend),
        "category_totals": list(category_totals),
    })


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def expense_lifecycle(request, id, action_name):
    denied = require_permission(request.user, "expenses.update")
    if denied:
        return denied
    expense = get_object_or_404(Expenses, id=id, tenant=request.user.tenant)
    if hasattr(expense, "salary_payment") or hasattr(expense, "salary_advance"):
        return Response({"detail": "Payroll cash expenses cannot be archived or edited."}, status=status.HTTP_400_BAD_REQUEST)
    if action_name == "archive":
        expense.is_archived = True
        expense.save(update_fields=["is_archived", "updated_at"])
    elif action_name == "restore":
        expense.is_archived = False
        expense.save(update_fields=["is_archived", "updated_at"])
    else:
        return Response({"detail": "Invalid action."}, status=status.HTTP_400_BAD_REQUEST)
    return Response(ExpensesSerializer(expense).data)


class ExpenseCategoryViewSet(viewsets.ModelViewSet):
    permission_classes = [HasRBACPermission]
    rbac_resource = "expenses"
    serializer_class = ExpenseCategorySerializer

    def get_queryset(self):
        return ExpenseCategory.objects.filter(tenant=self.request.user.tenant)

    def perform_create(self, serializer):
        serializer.save(tenant=self.request.user.tenant)


class BudgetViewSet(viewsets.ModelViewSet):
    permission_classes = [HasRBACPermission]
    rbac_resource = "expenses"
    serializer_class = BudgetSerializer

    def get_queryset(self):
        return Budget.objects.filter(tenant=self.request.user.tenant).select_related("category")

    def perform_create(self, serializer):
        serializer.save(tenant=self.request.user.tenant)


class RecurringExpenseViewSet(viewsets.ModelViewSet):
    permission_classes = [HasRBACPermission]
    rbac_resource = "expenses"
    serializer_class = RecurringExpenseSerializer

    def get_queryset(self):
        return RecurringExpense.objects.filter(tenant=self.request.user.tenant).select_related("category")

    def perform_create(self, serializer):
        serializer.save(tenant=self.request.user.tenant)

@api_view(['GET','POST'])
def roomApi(request):
    denied = method_permission("batches", request)
    if denied:
        return denied
    if request.method=='GET':
        rooms = RoomOfClass.objects.filter(
    tenant=request.user.tenant
).prefetch_related(Prefetch("classes", queryset=batch_queryset(Classes.objects.all())))
        serializer=RoomSerializer(rooms,many=True,context={"request": request})
        return Response(serializer.data)
    if request.method=='POST':
        serializer=RoomSerializer(data=request.data,context={"request": request})
        if serializer.is_valid():
            serializer.save(
    tenant=request.user.tenant
)
            return Response({'message':'New room saved!'})

        print(serializer.errors)
        return Response(serializer.errors,status=400)
class roomDetailsView(RetrieveUpdateDestroyAPIView):
    permission_classes = [HasRBACPermission]
    rbac_resource = "batches"
    def get_queryset(self):
        return RoomOfClass.objects.filter(tenant=self.request.user.tenant).prefetch_related(
            Prefetch("classes", queryset=batch_queryset(Classes.objects.all()))
        )
    serializer_class=RoomSerializer
    lookup_field='id'

class expenseDetailsView(RetrieveUpdateDestroyAPIView):
    permission_classes = [HasRBACPermission]
    rbac_resource = "expenses"
    def get_queryset(self):
        return Expenses.objects.filter(
            tenant=self.request.user.tenant
        )
    serializer_class=ExpensesSerializer
    lookup_field='id'

    def perform_update(self, serializer):
        serializer.save()

    def destroy(self, request, *args, **kwargs):
        expense = self.get_object()
        if hasattr(expense, "salary_payment") or hasattr(expense, "salary_advance"):
            return Response({"detail": "Payroll cash expenses cannot be archived."}, status=status.HTTP_400_BAD_REQUEST)
        expense.is_archived = True
        expense.save(update_fields=["is_archived", "updated_at"])
        return Response(ExpensesSerializer(expense).data, status=status.HTTP_200_OK)

class FinancialSummaryView(APIView):
    permission_classes = [HasRBACPermission]
    rbac_resource = "fees"

    def get(self, request):
        tenant = request.user.tenant

        total_earnings = collection_cash_total(tenant=tenant)

        total_expenses = Expenses.objects.filter(
            tenant=tenant
        ).aggregate(
            total=Sum("amount")
        )["total"] or 0
        net_balance=total_earnings-total_expenses

        return Response({
            'total_earnings':total_earnings,
            'total_expenses':total_expenses,
            'net_balance':net_balance
        })

class ExpenseHistoryApiView(generics.ListAPIView):
    permission_classes = [HasRBACPermission]
    rbac_resource = "expenses"

    def get_queryset(self):
        return ExpenseHistory.objects.filter(
            tenant=self.request.user.tenant
        ).order_by("-date_time")
    serializer_class=ExpenseHistorySerializer

class TimetableListView(generics.ListCreateAPIView):
    permission_classes = [HasRBACPermission]
    rbac_resource = "batches"

    def get_queryset(self):
        queryset = batch_queryset(Classes.objects.filter(
            tenant=self.request.user.tenant
        )).order_by("start_time")
        if is_teacher_user(self.request.user):
            queryset = queryset.filter(teachers=self.request.user.teacher_profile)
        return queryset
    serializer_class = ClassesSerializer

@api_view(['GET'])
@permission_classes([IsAuthenticated])
def student_profile(request):
    try:
        return Response(student_profile_payload(request.user))
    except Students.DoesNotExist:
        return Response({"error": "Student profile not found"}, status=404)

def get_student_for_user(user):
    return Students.objects.select_related("user", "tenant").get(user=user)


def student_profile_payload(user):
    student = get_student_for_user(user)
    active_enrollments = list(
        Enrollment.objects.filter(active_enrollment_q(), student=student)
        .select_related("course", "batch").order_by("-enrollment_date", "-pk")
    )
    return {
        "id": student.id,
        "name": student.name,
        "father_name": student.f_name,
        "roll_number": student.role_number,
        "student_number": student.student_number,
        "username": user.username,
        "email": user.email,
        "phone": user.phone or student.parent_mobile_number,
        "parent_mobile_number": student.parent_mobile_number,
        "address": student.address,
        "enrollment_date": student.enrollment_date,
        "status": "active" if student.is_active and user.is_active else "inactive",
        "current_course": "; ".join(dict.fromkeys(item.course.name for item in active_enrollments if item.course_id)),
        "current_batch": "; ".join(item.batch.name for item in active_enrollments if item.batch_id),
        "current_enrollments": [enrollment_row(item) for item in active_enrollments],
        "tenant": student.tenant.name if student.tenant_id else "",
    }


def enrollment_row(enrollment):
    teachers = [teacher.full_name for teacher in enrollment.batch.teachers.all()] if enrollment.batch_id else []
    total_days = max((enrollment.batch.endDate - enrollment.batch.startDate).days, 1) if enrollment.batch_id else 1
    elapsed_days = max((timezone.localdate() - enrollment.batch.startDate).days, 0) if enrollment.batch_id else 0
    return {
        "id": enrollment.id,
        "course": enrollment.course_id,
        "course_name": enrollment.course.name if enrollment.course_id else "",
        "batch": enrollment.batch_id,
        "batch_name": enrollment.batch.name if enrollment.batch_id else "",
        "teachers": teachers,
        "start_date": enrollment.batch.startDate if enrollment.batch_id else enrollment.enrollment_date,
        "end_date": enrollment.batch.endDate if enrollment.batch_id else enrollment.completed_date,
        "enrollment_date": enrollment.enrollment_date,
        "status": enrollment.status,
        "completed_date": enrollment.completed_date,
        "certificate_issued": enrollment.certificate_issued,
        "remarks": enrollment.remarks,
        "progress": min(100, round((elapsed_days / total_days) * 100, 2)),
    }


def student_enrollments_payload(user):
    student = get_student_for_user(user)
    enrollments = list(
        Enrollment.objects.filter(student=student)
        .select_related("course", "batch")
        .prefetch_related("batch__teachers")
        .order_by("-enrollment_date")
    )
    active = [item for item in enrollments if item.status == Enrollment.Status.ACTIVE and not item.is_archived]
    past = [item for item in enrollments if item not in active]
    return {
        "current_enrollments": [enrollment_row(item) for item in active],
        "past_enrollments": [enrollment_row(item) for item in past],
        "courses": [
            {
                "id": item.course_id,
                "name": item.course.name if item.course_id else "",
                "code": item.course.code if item.course_id else "",
                "status": item.status,
                "batch": item.batch.name if item.batch_id else "",
            }
            for item in enrollments
        ],
        "batches": [
            {
                "id": item.batch_id,
                "name": item.batch.name if item.batch_id else "",
                "course": item.course.name if item.course_id else "",
                "start_date": item.batch.startDate if item.batch_id else None,
                "end_date": item.batch.endDate if item.batch_id else None,
                "teachers": [teacher.full_name for teacher in item.batch.teachers.all()] if item.batch_id else [],
                "status": item.status,
            }
            for item in enrollments
        ],
    }


def student_attendance_payload(user):
    student = get_student_for_user(user)
    records = list(
        Attendance.objects.filter(student=student, is_marked=True)
        .select_related("enrollment", "class_fk", "class_fk__course", "course", "teacher")
        .order_by("-date")
    )
    total = len(records)
    present = len([row for row in records if row.is_present or row.status in [Attendance.Status.PRESENT, Attendance.Status.LATE, Attendance.Status.EXCUSED]])
    monthly = {}
    by_course = {}
    for record in records:
        month = record.date.strftime("%Y-%m")
        monthly.setdefault(month, {"month": month, "present": 0, "absent": 0})
        monthly[month]["present" if record.is_present else "absent"] += 1
        course_name = record.course.name if record.course_id else record.class_fk.course.name if record.class_fk_id and record.class_fk.course_id else record.class_fk.name
        by_course.setdefault(course_name, {"course": course_name, "present": 0, "absent": 0})
        by_course[course_name]["present" if record.is_present else "absent"] += 1
    return {
        "summary": {
            "total": total,
            "present": present,
            "absent": total - present,
            "percentage": round((present / total) * 100, 2) if total else 0,
        },
        "by_month": list(monthly.values()),
        "by_course": [
            {**row, "percentage": round((row["present"] / (row["present"] + row["absent"])) * 100, 2) if row["present"] + row["absent"] else 0}
            for row in by_course.values()
        ],
        "history": [
            {
                "id": record.id,
                "date": record.date,
                "course": record.course.name if record.course_id else record.class_fk.course.name if record.class_fk_id and record.class_fk.course_id else record.class_fk.name,
                "batch": record.class_fk.name if record.class_fk_id else "",
                "status": record.status,
                "is_present": record.is_present,
                "check_in_time": record.check_in_time,
                "check_out_time": record.check_out_time,
                "remarks": record.remarks,
            }
            for record in records[:120]
        ],
    }


def student_assessments_payload(user):
    student = get_student_for_user(user)
    visible_statuses = [
        Assessment.Status.SCHEDULED,
        Assessment.Status.CLOSED,
        Assessment.Status.PUBLISHED,
    ]
    enrollments = Enrollment.objects.filter(student=student, status=Enrollment.Status.ACTIVE, is_archived=False)
    assessments = Assessment.objects.filter(
        (
            Q(batch__enrollments__in=enrollments)
            | Q(batch__isnull=True, course__enrollments__in=enrollments)
            | Q(results__student=student)
        ),
        tenant=student.tenant,
        status__in=visible_statuses,
    ).select_related("course", "batch", "teacher").distinct().order_by("-assessment_date")
    results = AssessmentResult.objects.filter(
        student=student,
        assessment__status__in=visible_statuses,
    ).select_related("assessment", "course", "batch", "teacher").order_by("-submitted_at", "-pk")
    results_by_assessment = {}
    result_by_assessment = {}
    for result in results:
        results_by_assessment.setdefault(result.assessment_id, []).append(result)
        result_by_assessment.setdefault(result.assessment_id, result)
    return {
        "assessments": [
            {
                "id": item.id,
                "title": item.title,
                "description": item.description,
                "type": item.assessment_type,
                "course": item.course.name if item.course_id else "",
                "batch": item.batch.name if item.batch_id else "",
                "teacher": item.teacher.full_name if item.teacher_id else "",
                "date": item.assessment_date,
                "maximum_marks": float(item.maximum_marks),
                "passing_marks": float(item.passing_marks),
                "status": item.status,
                "results": [
                    {"id": result.pk, "enrollment": result.enrollment_id, "batch_id": result.batch_id,
                     "batch": result.batch.name if result.batch_id else "", "marks_obtained": float(result.marks_obtained),
                     "percentage": float(result.percentage), "grade": result.grade, "is_passed": result.is_passed}
                    for result in results_by_assessment.get(item.id, [])
                ],
                "result_id": result_by_assessment[item.id].id if item.id in result_by_assessment else None,
                "marks_obtained": float(result_by_assessment[item.id].marks_obtained) if item.id in result_by_assessment else None,
                "percentage": float(result_by_assessment[item.id].percentage) if item.id in result_by_assessment else None,
                "grade": result_by_assessment[item.id].grade if item.id in result_by_assessment else "",
                "is_passed": result_by_assessment[item.id].is_passed if item.id in result_by_assessment else None,
            }
            for item in assessments[:120]
        ]
    }


def student_marks_payload(user):
    student = get_student_for_user(user)
    visible_statuses = [
        Assessment.Status.SCHEDULED,
        Assessment.Status.CLOSED,
        Assessment.Status.PUBLISHED,
    ]
    results = list(
        AssessmentResult.objects.filter(student=student, assessment__status__in=visible_statuses)
        .select_related("assessment", "course", "batch", "teacher")
        .order_by("-assessment__assessment_date", "-submitted_at")
    )
    stats = AssessmentResult.objects.filter(student=student, assessment__status__in=visible_statuses).aggregate(
        average=Avg("percentage"),
        highest=Max("percentage"),
        lowest=Min("percentage"),
    )
    course_scores = {}
    for result in results:
        label = result.course.name if result.course_id else result.assessment.course.name if result.assessment.course_id else "Unassigned"
        course_scores.setdefault(label, []).append(float(result.percentage or 0))
    course_averages = [{"course": course, "average": round(sum(scores) / len(scores), 2)} for course, scores in course_scores.items() if scores]
    return {
        "summary": {
            "average_score": round(float(stats["average"] or 0), 2),
            "highest_score": round(float(stats["highest"] or 0), 2),
            "lowest_score": round(float(stats["lowest"] or 0), 2),
            "gpa": round((float(stats["average"] or 0) / 100) * 4, 2),
            "strongest_course": max(course_averages, key=lambda item: item["average"], default=None),
            "weakest_course": min(course_averages, key=lambda item: item["average"], default=None),
        },
        "results": [
            {
                "id": result.id,
                "assessment": result.assessment.title,
                "course": result.course.name if result.course_id else result.assessment.course.name if result.assessment.course_id else "",
                "batch": result.batch.name if result.batch_id else result.assessment.batch.name if result.assessment.batch_id else "",
                "teacher": result.teacher.full_name if result.teacher_id else result.assessment.teacher.full_name if result.assessment.teacher_id else "",
                "date": result.assessment.assessment_date,
                "marks_obtained": float(result.marks_obtained),
                "maximum_marks": float(result.assessment.maximum_marks),
                "percentage": float(result.percentage),
                "grade": result.grade,
                "remarks": result.remarks,
                "is_passed": result.is_passed,
            }
            for result in results
        ],
        "course_averages": course_averages,
        "performance_trend": [
            {"date": result.assessment.assessment_date, "assessment": result.assessment.title, "percentage": float(result.percentage)}
            for result in reversed(results)
        ],
    }


def student_assignments_payload(user):
    student = get_student_for_user(user)
    submissions = list(
        Submission.objects.filter(student=student)
        .select_related("assignment", "assignment__class_assigned", "assignment__class_assigned__course")
        .order_by("-assignment__due_date")
    )
    return {
        "assignments": [
            {
                "id": submission.assignment_id,
                "title": submission.assignment.title,
                "description": submission.assignment.discription,
                "due_date": submission.assignment.due_date,
                "total_marks": submission.assignment.total_marks,
                "batch": submission.assignment.class_assigned.name if submission.assignment.class_assigned_id else "",
                "course": submission.assignment.class_assigned.course.name if submission.assignment.class_assigned_id and submission.assignment.class_assigned.course_id else "",
                "submission": {
                    "id": submission.id,
                    "status": submission.status,
                    "marks_obtained": submission.marks_obtained,
                    "suggestion": submission.suggestion,
                    "submitted_at": submission.submitted_at,
                },
            }
            for submission in submissions
        ]
    }


def student_fees_payload(user):
    student = get_student_for_user(user)
    invoices = list(
        Invoice.objects.filter(student=student).select_related("enrollment", "course", "batch").prefetch_related("payments").order_by("-billing_year", "-billing_month", "-created_at")
    )
    payments = list(Payment.objects.filter(student=student).select_related("invoice", "enrollment", "enrollment__course", "enrollment__batch").order_by("-payment_date", "-created_at"))
    ledger_entries = list(StudentLedgerEntry.objects.filter(student=student).select_related("invoice", "payment", "created_by").order_by("-transaction_date", "-created_at")[:120])
    return {
        "summary": {
            "total_invoiced": sum(float(invoice.final_amount or 0) for invoice in invoices),
            "total_discounts": sum(float(invoice.discount or 0) for invoice in invoices),
            "total_paid": sum(float(invoice.paid_amount or 0) for invoice in invoices),
            "outstanding": sum(float(invoice.balance or 0) for invoice in invoices),
            "paid_invoices": len([invoice for invoice in invoices if invoice.status == Invoice.Status.PAID]),
            "due_invoices": len([invoice for invoice in invoices if invoice.status in [Invoice.Status.PENDING, Invoice.Status.PARTIAL, Invoice.Status.OVERDUE]]),
        },
        "upcoming_due_date": min([invoice.due_date for invoice in invoices if invoice.balance > 0], default=None),
        "invoices": [
            {
                "id": invoice.id,
                "invoice_number": invoice.invoice_number,
                "course": invoice.course.name if invoice.course_id else "",
                "batch": invoice.batch.name if invoice.batch_id else "",
                "month": invoice.billing_month or invoice.month,
                "year": invoice.billing_year or invoice.year,
                "due_date": invoice.due_date,
                "amount": float(invoice.amount or 0),
                "discount": float(invoice.discount or 0),
                "final_amount": float(invoice.final_amount),
                "paid_amount": float(invoice.paid_amount),
                "balance": float(invoice.balance),
                "status": invoice.status,
            }
            for invoice in invoices
        ],
        "payments": [
            {
                "id": payment.id,
                "receipt_number": payment.receipt_number,
                "invoice": payment.invoice.invoice_number,
                "payment_date": payment.payment_date,
                "payment_method": payment.payment_method,
                "amount_paid": float(payment.amount_paid),
                "reference_number": payment.reference_number,
            }
            for payment in payments
        ],
        "ledger": [
            {
                "id": entry.id,
                "date": entry.transaction_date,
                "type": entry.transaction_type,
                "description": entry.description,
                "debit": float(entry.debit),
                "credit": float(entry.credit),
                "balance": float(entry.balance),
                "reference_number": entry.reference_number,
            }
            for entry in ledger_entries
        ],
    }


def student_announcements_payload(user):
    student = get_student_for_user(user)
    return {"announcements": list(Events.objects.filter(tenant=student.tenant).order_by("-date").values("id", "title", "discription", "date", "image")[:20])}


def student_notifications_payload(user):
    return {"notifications": list(Notification.objects.filter(recipient=user).values("id", "title", "message", "notification_type", "is_read", "created_at")[:30])}


def student_dashboard_payload(user):
    student = Students.objects.select_related("user", "tenant").prefetch_related(
        "enrollments__course",
        "enrollments__batch__teachers",
        "attendances__class_fk",
        "assessment_results__assessment",
        "assessment_results__course",
        "assessment_results__batch",
        "assessment_results__teacher",
        "invoices__payments",
    ).get(user=user)

    enrollments = list(student.enrollments.select_related("course", "batch").prefetch_related("batch__teachers"))
    active_enrollments = [item for item in enrollments if item.status == Enrollment.Status.ACTIVE and not item.is_archived]
    past_enrollments = [item for item in enrollments if item not in active_enrollments]

    published_results = list(
        AssessmentResult.objects.filter(student=student, assessment__status=Assessment.Status.PUBLISHED)
        .select_related("assessment", "course", "batch", "teacher", "enrollment")
        .order_by("-assessment__assessment_date", "-submitted_at")
    )
    attendance_records = list(
        Attendance.objects.filter(student=student, is_marked=True).select_related("enrollment", "class_fk", "class_fk__course").order_by("-date")
    )
    invoices = list(
        Invoice.objects.filter(student=student)
        .select_related("enrollment", "course", "batch")
        .prefetch_related("payments")
        .order_by("-billing_year", "-billing_month", "-created_at")
    )
    payments = list(
        Payment.objects.filter(student=student)
        .select_related("invoice", "enrollment", "enrollment__course", "enrollment__batch")
        .order_by("-payment_date", "-created_at")
    )
    ledger_entries = list(
        StudentLedgerEntry.objects.filter(student=student)
        .select_related("invoice", "payment", "created_by")
        .order_by("-transaction_date", "-created_at")[:120]
    )

    result_stats = AssessmentResult.objects.filter(student=student, assessment__status=Assessment.Status.PUBLISHED).aggregate(
        average=Avg("percentage"),
        highest=Max("percentage"),
        lowest=Min("percentage"),
    )
    total_attendance = len(attendance_records)
    present_attendance = len([row for row in attendance_records if row.is_present])
    completed_enrollments = len([item for item in enrollments if item.status == Enrollment.Status.COMPLETED])

    course_scores = {}
    for result in published_results:
        label = result.course.name if result.course_id else "Unassigned"
        course_scores.setdefault(label, []).append(float(result.percentage or 0))
    course_averages = [
        {"course": course, "average": round(sum(scores) / len(scores), 2)}
        for course, scores in course_scores.items()
        if scores
    ]
    strongest = max(course_averages, key=lambda item: item["average"], default=None)
    weakest = min(course_averages, key=lambda item: item["average"], default=None)

    monthly_attendance = {}
    attendance_by_course = {}
    for record in attendance_records:
        month = record.date.strftime("%Y-%m")
        monthly_attendance.setdefault(month, {"month": month, "present": 0, "absent": 0})
        monthly_attendance[month]["present" if record.is_present else "absent"] += 1
        course_name = record.class_fk.course.name if record.class_fk_id and record.class_fk.course_id else record.class_fk.name
        attendance_by_course.setdefault(course_name, {"course": course_name, "present": 0, "absent": 0})
        attendance_by_course[course_name]["present" if record.is_present else "absent"] += 1

    fee_summary = {
        "total_invoiced": sum(float(invoice.final_amount or 0) for invoice in invoices),
        "total_discounts": sum(float(invoice.discount or 0) for invoice in invoices),
        "total_paid": sum(float(invoice.paid_amount or 0) for invoice in invoices),
        "outstanding": sum(float(invoice.balance or 0) for invoice in invoices),
        "paid_invoices": len([invoice for invoice in invoices if invoice.status == Invoice.Status.PAID]),
        "due_invoices": len([invoice for invoice in invoices if invoice.status in [Invoice.Status.PENDING, Invoice.Status.PARTIAL, Invoice.Status.OVERDUE]]),
    }

    def enrollment_row(enrollment):
        teachers = [teacher.full_name for teacher in enrollment.batch.teachers.all()] if enrollment.batch_id else []
        total_days = max((enrollment.batch.endDate - enrollment.batch.startDate).days, 1) if enrollment.batch_id else 1
        elapsed_days = max((timezone.localdate() - enrollment.batch.startDate).days, 0) if enrollment.batch_id else 0
        return {
            "id": enrollment.id,
            "course": enrollment.course_id,
            "course_name": enrollment.course.name,
            "batch": enrollment.batch_id,
            "batch_name": enrollment.batch.name,
            "teachers": teachers,
            "start_date": enrollment.batch.startDate if enrollment.batch_id else enrollment.enrollment_date,
            "end_date": enrollment.batch.endDate if enrollment.batch_id else enrollment.completed_date,
            "enrollment_date": enrollment.enrollment_date,
            "status": enrollment.status,
            "completed_date": enrollment.completed_date,
            "certificate_issued": enrollment.certificate_issued,
            "remarks": enrollment.remarks,
            "progress": min(100, round((elapsed_days / total_days) * 100, 2)),
        }

    return {
        "profile": {
            "id": student.id,
            "name": student.name,
            "username": user.username,
            "email": user.email,
            "phone": user.phone or student.parent_mobile_number,
            "father_name": student.f_name,
            "roll_number": student.role_number,
            "address": student.address,
            "status": "active" if student.is_active and user.is_active else "inactive",
        },
        "current_enrollments": [enrollment_row(item) for item in active_enrollments],
        "past_enrollments": [enrollment_row(item) for item in past_enrollments],
        "assessment_results": [
            {
                "id": result.id,
                "assessment": result.assessment.title,
                "course": result.course.name if result.course_id else "",
                "course_id": result.course_id,
                "batch": result.batch.name if result.batch_id else "",
                "batch_id": result.batch_id,
                "teacher": result.teacher.full_name if result.teacher_id else "",
                "date": result.assessment.assessment_date,
                "marks_obtained": float(result.marks_obtained),
                "maximum_marks": float(result.assessment.maximum_marks),
                "percentage": float(result.percentage),
                "grade": result.grade,
                "remarks": result.remarks,
                "is_passed": result.is_passed,
                "status": result.assessment.status,
            }
            for result in published_results
        ],
        "attendance": {
            "summary": {
                "total": total_attendance,
                "present": present_attendance,
                "absent": total_attendance - present_attendance,
                "percentage": round((present_attendance / total_attendance) * 100, 2) if total_attendance else 0,
            },
            "by_month": list(monthly_attendance.values()),
            "by_course": [
                {
                    **row,
                    "percentage": round((row["present"] / (row["present"] + row["absent"])) * 100, 2) if row["present"] + row["absent"] else 0,
                }
                for row in attendance_by_course.values()
            ],
            "history": [
                {
                    "id": record.id,
                    "date": record.date,
                    "course": record.class_fk.course.name if record.class_fk_id and record.class_fk.course_id else record.class_fk.name,
                    "batch": record.class_fk.name if record.class_fk_id else "",
                    "is_present": record.is_present,
                }
                for record in attendance_records[:120]
            ],
        },
        "fees": {
            "summary": fee_summary,
            "current_month_invoice": next(
                (
                    invoice.id
                    for invoice in invoices
                    if (invoice.billing_month or invoice.month) == timezone.localdate().month and (invoice.billing_year or invoice.year) == timezone.localdate().year
                ),
                None,
            ),
            "upcoming_due_date": min([invoice.due_date for invoice in invoices if invoice.balance > 0], default=None),
            "invoices": [
                {
                    "id": invoice.id,
                    "invoice_number": invoice.invoice_number,
                    "enrollment": invoice.enrollment_id,
                    "course": invoice.course.name if invoice.course_id else "",
                    "batch": invoice.batch.name if invoice.batch_id else "",
                    "month": invoice.billing_month or invoice.month,
                    "year": invoice.billing_year or invoice.year,
                    "due_date": invoice.due_date,
                    "monthly_fee": float(invoice.monthly_fee or invoice.amount),
                    "discount": float(invoice.discount or 0),
                    "previous_balance": float(invoice.previous_balance or 0),
                    "late_fee": float(invoice.late_fee or 0),
                    "total_amount": float(invoice.total_amount or invoice.final_amount),
                    "final_amount": float(invoice.final_amount),
                    "paid_amount": float(invoice.paid_amount),
                    "balance": float(invoice.balance),
                    "status": invoice.status,
                }
                for invoice in invoices
            ],
            "payments": [
                {
                    "id": payment.id,
                    "receipt_number": payment.receipt_number,
                    "invoice": payment.invoice.invoice_number,
                    "course": payment.enrollment.course.name if payment.enrollment_id else "",
                    "batch": payment.enrollment.batch.name if payment.enrollment_id else "",
                    "payment_date": payment.payment_date,
                    "payment_method": payment.payment_method,
                    "amount_paid": float(payment.amount_paid),
                    "reference_number": payment.reference_number,
                }
                for payment in payments
            ],
            "ledger": [
                {
                    "id": entry.id,
                    "date": entry.transaction_date,
                    "type": entry.transaction_type,
                    "description": entry.description,
                    "debit": float(entry.debit),
                    "credit": float(entry.credit),
                    "balance": float(entry.balance),
                    "reference_number": entry.reference_number,
                    "invoice": entry.invoice.invoice_number if entry.invoice_id else "",
                    "payment": entry.payment.receipt_number if entry.payment_id else "",
                    "created_by": entry.created_by.username if entry.created_by_id else "",
                }
                for entry in ledger_entries
            ],
        },
        "certificates": [
            {
                "id": enrollment.id,
                "course": enrollment.course.name,
                "batch": enrollment.batch.name,
                "completed_date": enrollment.completed_date,
            }
            for enrollment in enrollments
            if enrollment.certificate_issued
        ],
        "notifications": list(
            Notification.objects.filter(recipient=user).values("id", "title", "message", "notification_type", "is_read", "created_at")[:20]
        ),
        "announcements": list(
            Events.objects.filter(tenant=student.tenant).order_by("-date").values("id", "title", "discription", "date", "image")[:10]
        ),
        "analytics": {
            "average_score": round(float(result_stats["average"] or 0), 2),
            "highest_score": round(float(result_stats["highest"] or 0), 2),
            "lowest_score": round(float(result_stats["lowest"] or 0), 2),
            "gpa": round((float(result_stats["average"] or 0) / 100) * 4, 2),
            "attendance_rate": round((present_attendance / total_attendance) * 100, 2) if total_attendance else 0,
            "course_completion_rate": round((completed_enrollments / len(enrollments)) * 100, 2) if enrollments else 0,
            "strongest_course": strongest,
            "weakest_course": weakest,
            "performance_trend": [
                {"date": result.assessment.assessment_date, "assessment": result.assessment.title, "percentage": float(result.percentage)}
                for result in reversed(published_results)
            ],
            "course_averages": course_averages,
        },
    }


def simple_pdf_response(filename, lines):
    text = "\\n".join(str(line)[:150].replace("(", "[").replace(")", "]") for line in lines)
    stream = f"BT /F1 10 Tf 40 780 Td ({text}) Tj ET".encode("latin-1", errors="ignore")
    objects = [
        b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
        b"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
        b"3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj",
        b"4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj",
        b"5 0 obj << /Length " + str(len(stream)).encode() + b" >> stream\n" + stream + b"\nendstream endobj",
    ]
    pdf = b"%PDF-1.4\n"
    offsets = [0]
    for obj in objects:
        offsets.append(len(pdf))
        pdf += obj + b"\n"
    xref = len(pdf)
    pdf += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    pdf += b"".join(f"{offset:010d} 00000 n \n".encode() for offset in offsets[1:])
    pdf += f"trailer << /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode()
    response = HttpResponse(pdf, content_type="application/pdf")
    response["Content-Disposition"] = f'attachment; filename="{filename}.pdf"'
    return response


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def student_dashboard(request):
    if not hasattr(request.user, "student_profile"):
        return Response({"detail": "Student profile not found."}, status=status.HTTP_404_NOT_FOUND)
    return Response({
        "profile": student_profile_payload(request.user),
        **student_enrollments_payload(request.user),
        "attendance": student_attendance_payload(request.user),
        "fees": student_fees_payload(request.user),
        **student_marks_payload(request.user),
        **student_assignments_payload(request.user),
        **student_announcements_payload(request.user),
        **student_notifications_payload(request.user),
    })


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def student_assessments(request):
    return Response(student_assessments_payload(request.user))


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def student_marks(request):
    return Response(student_marks_payload(request.user))


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def student_assignments(request):
    return Response(student_assignments_payload(request.user))


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def student_enrollments(request):
    return Response(student_enrollments_payload(request.user))


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def student_attendance(request):
    return Response(student_attendance_payload(request.user))


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def student_fees(request):
    return Response(student_fees_payload(request.user))


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def student_announcements(request):
    return Response(student_announcements_payload(request.user))


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def student_notifications(request):
    return Response(student_notifications_payload(request.user))


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def student_invoice_download(request, invoice_id):
    student = getattr(request.user, "student_profile", None)
    invoice = get_object_or_404(Invoice.objects.select_related("student", "course", "batch"), id=invoice_id, student=student)
    return simple_pdf_response(
        invoice.invoice_number,
        [
            f"Invoice {invoice.invoice_number}",
            f"Student: {invoice.student.name}",
            f"Course: {invoice.course.name if invoice.course_id else ''}",
            f"Batch: {invoice.batch.name if invoice.batch_id else ''}",
            f"Period: {invoice.billing_month or invoice.month}/{invoice.billing_year or invoice.year}",
            f"Due date: {format_calendar_date(invoice.due_date, get_module_calendar(request.user.tenant, 'invoices'))}",
            f"Total: {invoice.final_amount}",
            f"Paid: {invoice.paid_amount}",
            f"Balance: {invoice.balance}",
            f"Status: {invoice.status}",
        ],
    )


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def student_payment_receipt(request, payment_id):
    student = getattr(request.user, "student_profile", None)
    payment = get_object_or_404(Payment.objects.select_related("invoice", "student", "enrollment__course", "enrollment__batch"), id=payment_id, student=student)
    return simple_pdf_response(
        payment.receipt_number,
        [
            f"Receipt {payment.receipt_number}",
            f"Invoice: {payment.invoice.invoice_number}",
            f"Student: {payment.student.name if payment.student_id else ''}",
            f"Course: {payment.enrollment.course.name if payment.enrollment_id else ''}",
            f"Batch: {payment.enrollment.batch.name if payment.enrollment_id else ''}",
            f"Date: {format_calendar_date(payment.payment_date, get_module_calendar(request.user.tenant, 'fees'))}",
            f"Method: {payment.payment_method}",
            f"Amount: {payment.amount_paid}",
            f"Reference: {payment.reference_number}",
        ],
    )


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def student_ledger_download(request):
    student = getattr(request.user, "student_profile", None)
    rows = StudentLedgerEntry.objects.filter(student=student).order_by("transaction_date", "created_at")[:200]
    lines = [
        f"Student: {student.name if student else ''}",
        "Date | Type | Reference | Debit | Credit | Balance | Description",
    ]
    lines.extend(
        f"{format_calendar_date(row.transaction_date, get_module_calendar(request.user.tenant, 'fees'))} | {row.transaction_type} | {row.reference_number} | {row.debit} | {row.credit} | {row.balance} | {row.description}"
        for row in rows
    )
    return simple_pdf_response("student-ledger", lines)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def student_certificate_download(request, enrollment_id):
    student = getattr(request.user, "student_profile", None)
    enrollment = get_object_or_404(Enrollment.objects.select_related("student", "course", "batch"), id=enrollment_id, student=student, certificate_issued=True)
    return simple_pdf_response(
        f"{enrollment.course.name}-certificate",
        [
            "Course Completion Certificate",
            f"Student: {enrollment.student.name}",
            f"Course: {enrollment.course.name}",
            f"Batch: {enrollment.batch.name}",
            f"Completed date: {format_calendar_date(enrollment.completed_date, get_module_calendar(request.user.tenant, 'certificates'))}",
            "Certificate status: Issued",
        ],
    )

@api_view(["GET"])
def teacher_profile(request):
    try:
        teacher=request.user.teacher_profile
        serializer=TeachersSerializer(teacher,context={"request": request})
        return Response(serializer.data)
    except Teachers.DoesNotExist:
        return Response({"error": "Teacher profile not found"}, status=404)



class MarksViewSet(viewsets.ModelViewSet):
    permission_classes = [HasRBACPermission]
    rbac_resource = "assessments"
    def get_queryset(self):
        queryset = Marks.objects.filter(active_student_q("student"), tenant=self.request.user.tenant).select_related("student", "enrollment__batch", "enrollment__course").order_by("-created_at", "-pk")
        if is_teacher_user(self.request.user):
            queryset = queryset.filter(enrollment__batch__teachers=self.request.user.teacher_profile).distinct()
        for param, field in (("class_id", "enrollment__batch_id"), ("batch", "enrollment__batch_id"), ("student", "student_id"), ("enrollment", "enrollment_id"), ("exam_type", "exam_type")):
            if self.request.query_params.get(param):
                queryset = queryset.filter(**{field: self.request.query_params[param]})
        return queryset
    serializer_class = MarksSerializer

    def create(self, request, *args, **kwargs):
        if isinstance(request.data, list):
            serializer = self.get_serializer(data=request.data, many=True)
            serializer.is_valid(raise_exception=True)
            identities = [(row["enrollment"].pk, row["exam_type"]) for row in serializer.validated_data]
            if len(identities) != len(set(identities)):
                raise APIValidationError("Each enrollment and exam type can only appear once in a marks request.")
            self.perform_bulk_create(serializer)
            return Response(serializer.data, status=status.HTTP_201_CREATED)
        else:
            return super().create(request, *args, **kwargs)

    def perform_create(self, serializer):
        serializer.save(tenant=self.request.user.tenant)

    @transaction.atomic
    def perform_bulk_create(self, serializer):
        serializer.save(tenant=self.request.user.tenant)

    @action(detail=False, methods=["patch"])
    def bulk_update(self,request,*args,**kwargs):
        if not isinstance(request.data,list):
            return Response({'detail':'Expected a list of objects'},
                             status=status.HTTP_400_BAD_REQUEST)

        updated=[]
        errors=[]

        for item in request.data:
            try:
                mark = get_object_or_404(self.get_queryset(), id=item["id"])
                serializer=self.get_serializer(mark,data=item,partial=True)
                serializer.is_valid(raise_exception=True)
                serializer.save()
                updated.append(serializer.data)
            except Exception as e:
                errors.append({"id": item.get("id"), "error": str(e)})
        return Response({"updated": updated, "errors": errors}, status=status.HTTP_200_OK)


class CourseViewSet(viewsets.ModelViewSet):
    permission_classes = [HasRBACPermission]
    rbac_resource = "courses"
    serializer_class = CourseSerializer
    # Courses are reference data used by selectors throughout the application.
    # Returning a paginated response here silently limited those selectors to
    # the global first page (25 records), because most consumers load this
    # endpoint once. Keep large transactional endpoints paginated, but always
    # return the complete tenant-scoped course list.
    pagination_class = None

    def get_queryset(self):
        return course_queryset(Course.objects.filter(tenant=self.request.user.tenant))

    def perform_create(self, serializer):
        serializer.save(tenant=self.request.user.tenant)

    @action(detail=True, methods=["post"])
    def archive(self, request, pk=None):
        course = self.get_object()
        course.archive()
        return Response(self.get_serializer(course).data)

    @action(detail=True, methods=["post"])
    def restore(self, request, pk=None):
        course = self.get_object()
        course.restore()
        return Response(self.get_serializer(course).data)


class EnrollmentViewSet(viewsets.ModelViewSet):
    permission_classes = [HasRBACPermission]
    rbac_resource = "students"
    serializer_class = EnrollmentSerializer

    def handle_exception(self, exc):
        if isinstance(exc, ValidationError):
            exc = APIValidationError(exc.message_dict if hasattr(exc, "message_dict") else exc.messages)
        return super().handle_exception(exc)

    def get_queryset(self):
        queryset = Enrollment.objects.filter(tenant=self.request.user.tenant).select_related("student__user", "course", "batch__course", "batch__roomOfClass")
        if self.request.query_params.get("operational") in ["1", "true", "yes"]:
            queryset = queryset.filter(active_enrollment_q())
        for field in ("student", "batch", "course", "status"):
            if self.request.query_params.get(field):
                queryset = queryset.filter(**{field: self.request.query_params[field]})
        if is_teacher_user(self.request.user):
            queryset = queryset.filter(batch__teachers=self.request.user.teacher_profile).distinct()
        return queryset

    def create_from_values(self, values):
        if not user_can_access_class(self.request.user, values["batch"]):
            raise PermissionDenied("You do not have permission to enroll students in this batch.")
        return create_enrollment(
            tenant=self.request.user.tenant, student=values["student"], batch=values["batch"],
            course=values.get("course"), enrollment_date=values.get("enrollment_date"),
            status=values.get("status", Enrollment.Status.ACTIVE), remarks=values.get("remarks", ""), created_by=self.request.user,
        )

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        if not isinstance(request.data, list):
            return super().create(request, *args, **kwargs)
        if not request.data:
            raise APIValidationError("Select at least one batch.")
        serializer = self.get_serializer(data=request.data, many=True)
        serializer.is_valid(raise_exception=True)
        enrollments = [self.create_from_values(values) for values in serializer.validated_data]
        return Response(self.get_serializer(enrollments, many=True).data, status=status.HTTP_201_CREATED)

    def perform_create(self, serializer):
        serializer.instance = self.create_from_values(serializer.validated_data)

    @transaction.atomic
    def perform_update(self, serializer):
        enrollment = serializer.instance
        values = serializer.validated_data
        if "status" in values:
            enrollment = transition_enrollment(enrollment, status=values["status"], completed_date=values.get("completed_date"), user=self.request.user)
        for field in ("remarks", "certificate_issued"):
            if field in values:
                setattr(enrollment, field, values[field])
        enrollment.save(update_fields=["remarks", "certificate_issued", "updated_at"])
        serializer.instance = enrollment

    def destroy(self, request, *args, **kwargs):
        enrollment = transition_enrollment(self.get_object(), status=Enrollment.Status.ARCHIVED, user=request.user)
        return Response(self.get_serializer(enrollment).data)

    def set_status(self, status_value):
        enrollment = transition_enrollment(self.get_object(), status=status_value, user=self.request.user)
        return Response(self.get_serializer(enrollment).data)

    @action(detail=True, methods=["post"])
    def complete(self, request, pk=None):
        return self.set_status(Enrollment.Status.COMPLETED)

    @action(detail=True, methods=["post"])
    def drop(self, request, pk=None):
        return self.set_status(Enrollment.Status.DROPPED)

    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        return self.set_status(Enrollment.Status.CANCELLED)

    @action(detail=True, methods=["post"])
    def archive(self, request, pk=None):
        return self.set_status(Enrollment.Status.ARCHIVED)

    @action(detail=True, methods=["post"])
    def transfer(self, request, pk=None):
        batch = get_object_or_404(Classes, id=request.data.get("batch"), tenant=request.user.tenant)
        new_enrollment = transfer_enrollment(self.get_object(), new_batch=batch, user=request.user, remarks=request.data.get("remarks", ""))
        return Response(self.get_serializer(new_enrollment).data, status=status.HTTP_201_CREATED)


class AssignmetViewSet(viewsets.ModelViewSet):
    permission_classes = [HasRBACPermission]
    rbac_resource = "assessments"
    parser_classes = [JSONParser, MultiPartParser, FormParser]

    serializer_class = AssignmentSerializer

    def get_queryset(self):
        queryset = Assignment.objects.filter(
            tenant=self.request.user.tenant
        ).select_related(
            "class_assigned"
        ).prefetch_related(assignment_submissions())
        if is_teacher_user(self.request.user):
            queryset = queryset.filter(class_assigned__teachers=self.request.user.teacher_profile)

        class_id = self.request.query_params.get("class_id")

        if class_id:
            queryset = queryset.filter(class_assigned_id=class_id)

        return queryset

    def create(self, request, *args, **kwargs):
        try:
            serializer = self.get_serializer(data=request.data)
            serializer.is_valid(raise_exception=True)
            class_assigned = serializer.validated_data["class_assigned"]
            if not user_can_access_class(request.user, class_assigned):
                return Response({"detail": "You do not have permission to create assignments for this class."}, status=status.HTTP_403_FORBIDDEN)
            assignment = serializer.save(
            tenant=request.user.tenant,
            created_by=request.user
        )

            enrollments = assignment.class_assigned.enrollments.filter(active_enrollment_q()).select_related("student", "student__user")
            submissions = [
    Submission(
        assignment=assignment,
        enrollment=enrollment,
        student=enrollment.student,
        status="pending",
        tenant=request.user.tenant
    )
    for enrollment in enrollments
]
            Submission.objects.bulk_create(submissions)

            headers = self.get_success_headers(serializer.data)
            return Response(serializer.data, status=status.HTTP_201_CREATED, headers=headers)

        except Exception as e:
            print("ERROR in create assignment:", e)
            traceback.print_exc()
            return Response({"error": str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    def destroy(self, request, *args, **kwargs):
        assignment = self.get_object()
        assignment.submissions.all().delete()
        assignment.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

class SubmissionViewSet(viewsets.ModelViewSet):
    permission_classes = [HasRBACPermission]
    rbac_resource = "assessments"
    parser_classes = [JSONParser, MultiPartParser, FormParser]

    serializer_class = SubmissionSerializer
    def get_queryset(self):
        queryset = Submission.objects.filter(
            active_student_q("student"),
            tenant=self.request.user.tenant
        ).select_related(
            "assignment",
            "student"
        )
        if is_teacher_user(self.request.user):
            queryset = queryset.filter(assignment__class_assigned__teachers=self.request.user.teacher_profile)
        return queryset

    @action(detail=False, methods=["patch"])
    def bulk_update(self, request):
        data = request.data
        updated_submissions = []

        for item in data:
            submission_id = item.get("id")
            student_id = item.get("student")
            assignment_id = item.get("assignment")

            # If submission exists, update
            if submission_id:
                try:
                    submission = Submission.objects.filter(active_student_q("student")).get(
    id=submission_id,
    tenant=request.user.tenant
)
                    if is_teacher_user(request.user) and not user_can_access_class(request.user, submission.assignment.class_assigned):
                        continue
                    submission.marks_obtained = item.get("marks_obtained")
                    submission.suggestion = item.get("suggestion", "")
                    submission.status = item.get("status", "pending")
                    submission.tenant = request.user.tenant
                    submission.save()
                    updated_submissions.append(submission)
                except Submission.DoesNotExist:
                    continue

            # If new submission (id is None but student is provided)
            elif student_id and assignment_id:
                assignment = get_object_or_404(Assignment, id=assignment_id, tenant=request.user.tenant)
                if is_teacher_user(request.user) and not user_can_access_class(request.user, assignment.class_assigned):
                    continue
                enrollment = Enrollment.objects.filter(
                    active_enrollment_q(),
                    tenant=request.user.tenant,
                    student_id=student_id,
                    batch=assignment.class_assigned,
                ).first()
                if not enrollment:
                    continue
                submission, created = Submission.objects.get_or_create(
    tenant=request.user.tenant,
    student_id=student_id,
    assignment_id=assignment_id,
    defaults={
        "enrollment": enrollment,
        "marks_obtained": item.get("marks_obtained"),
        "suggestion": item.get("suggestion", ""),
        "status": item.get("status", "pending"),
    },
)
                if not created:
                    # If it already exists, update values
                    submission.marks_obtained = item.get("marks_obtained")
                    submission.suggestion = item.get("suggestion", "")
                    submission.status = item.get("status", "pending")
                    submission.save()
                updated_submissions.append(submission)

        serializer = self.get_serializer(updated_submissions, many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)
