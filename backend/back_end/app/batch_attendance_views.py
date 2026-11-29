from datetime import date, timedelta

from django.db.models import Q
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from .enterprise_permissions import HasRBACPermission
from .models import Attendance, Classes, Enrollment, Students
from .shamsi import CALENDAR_SHAMSI, get_module_calendar, to_gregorian, to_shamsi

SHAMSI_MONTHS = ("Hamal", "Sawr", "Jawza", "Saratan", "Asad", "Sunbula", "Mizan", "Aqrab", "Qaws", "Jadi", "Dalwa", "Hut")
GREGORIAN_MONTHS = ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")
WEEKDAYS = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")


def register_month_key(value, calendar):
    year, month = to_shamsi(value)[:2] if calendar == CALENDAR_SHAMSI else (value.year, value.month)
    return f"{year:04d}-{month:02d}"


def register_month(key, calendar):
    year, month = map(int, key.split("-"))
    names = SHAMSI_MONTHS if calendar == CALENDAR_SHAMSI else GREGORIAN_MONTHS
    return {"key": key, "year": year, "month": month, "label": f"{names[month - 1]} {year}"}


def register_month_dates(month, calendar):
    year, number = month["year"], month["month"]
    convert = to_gregorian if calendar == CALENDAR_SHAMSI else date
    start = convert(year, number, 1)
    end = convert(year + (number == 12), 1 if number == 12 else number + 1, 1) - timedelta(days=1)
    dates = [
        {"date": (start + timedelta(days=index)).isoformat(), "day": index + 1, "weekday": WEEKDAYS[(start + timedelta(days=index)).weekday()]}
        for index in range((end - start).days + 1)
    ]
    return start, end, dates


class BatchAttendanceRegisterView(APIView):
    permission_classes = [HasRBACPermission]
    rbac_resource = "attendance"

    def get(self, request, id):
        user = request.user
        if not user.tenant_id or (user.role_id and user.role.slug == "student"):
            raise PermissionDenied("You do not have access to batch attendance.")
        batches = Classes.objects.filter(tenant=user.tenant).select_related("course")
        if user.role_id and user.role.slug == "teacher":
            profile = getattr(user, "teacher_profile", None)
            batches = batches.filter(teachers=profile) if profile else batches.none()
        batch = get_object_or_404(batches, pk=id)
        calendar = get_module_calendar(user.tenant, "batches")
        # Older registers have no tenant on Attendance; the owned batch and student establish scope.
        marked = Attendance.objects.filter(class_fk=batch, student__tenant=user.tenant, is_marked=True).filter(
            Q(tenant=user.tenant) | Q(tenant__isnull=True),
        )
        keys = sorted({register_month_key(value, calendar) for value in marked.order_by().values_list("date", flat=True).distinct()})
        months = [register_month(key, calendar) for key in keys]
        selected = request.query_params.get("month") or (keys[-1] if keys else None)
        if selected is not None and selected not in keys:
            raise ValidationError({"month": "Choose a month with recorded attendance."})
        payload = {
            "batch": {"id": batch.pk, "name": batch.name, "course_name": batch.course_name},
            "calendar_type": calendar, "months": months, "month": None,
            "dates": [], "students": [], "records": [],
        }
        if selected is None:
            return Response(payload)

        month = register_month(selected, calendar)
        start, end, dates = register_month_dates(month, calendar)
        records = marked.filter(date__range=(start, end)).order_by("student_id", "date")
        enrolled = Enrollment.objects.filter(
            tenant=user.tenant, batch=batch, enrollment_date__lte=end,
        ).filter(
            Q(completed_date__isnull=True) | Q(completed_date__gte=start),
        ).exclude(status__in=[Enrollment.Status.PENDING, Enrollment.Status.CANCELLED])
        # Keep former students and legacy attendance even when their current enrollment changes.
        students = Students.objects.filter(tenant=user.tenant).filter(
            Q(pk__in=enrolled.values("student_id")) | Q(pk__in=records.values("student_id")),
        ).order_by("name", "id")
        payload.update({
            "month": month,
            "dates": dates,
            "students": [
                {"id": student.pk, "name": student.name, "guardian_name": student.f_name, "student_number": student.formatted_student_number}
                for student in students
            ],
            "records": [
                {"id": record.pk, "student": record.student_id, "date": record.date.isoformat(),
                 "status": record.status or ("present" if record.is_present else "absent"), "remarks": record.remarks}
                for record in records
            ],
        })
        return Response(payload)
