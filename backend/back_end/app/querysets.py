"""Related data required by nested API responses, loaded in bounded queries."""
from django.db.models import Count, DecimalField, OuterRef, Prefetch, Subquery, Sum, Value
from django.db.models.functions import Coalesce

from .models import Attendance, Classes, Enrollment, Invoice, Marks, Submission, Teachers
from .student_eligibility import active_enrollment_q, active_student_q


def revenue_annotation(relation):
    invoices = Invoice.objects.filter(**{relation: OuterRef("pk")}).exclude(status=Invoice.Status.CANCELLED)
    total = invoices.order_by().values(relation).annotate(total=Sum("paid_amount")).values("total")[:1]
    return Coalesce(Subquery(total), Value(0), output_field=DecimalField(max_digits=12, decimal_places=2))


def teacher_queryset():
    return Teachers.objects.select_related("user").prefetch_related(
        Prefetch("classes", queryset=Classes.objects.select_related("course", "roomOfClass"))
    )


def assignment_submissions():
    return Prefetch("submissions", queryset=Submission.objects.filter(active_student_q("student")), to_attr="active_submissions")


def batch_queryset(queryset):
    enrollments = Enrollment.objects.filter(active_enrollment_q()).select_related(
        "student", "course", "batch__course", "batch__roomOfClass"
    )
    return queryset.select_related("course", "roomOfClass").annotate(
        revenue_total=revenue_annotation("batch_id"),
    ).prefetch_related(
        Prefetch("teachers", queryset=teacher_queryset()),
        Prefetch("enrollments", queryset=enrollments, to_attr="active_enrollments"),
        "assignments",
        Prefetch("assignments__submissions", queryset=Submission.objects.filter(active_student_q("student")), to_attr="active_submissions"),
    )


def course_queryset(queryset):
    enrollments = Enrollment.objects.filter(active_enrollment_q(), course_id=OuterRef("pk"))
    count = enrollments.order_by().values("course_id").annotate(total=Count("pk")).values("total")[:1]
    return queryset.annotate(
        active_students_total=Coalesce(Subquery(count), Value(0)),
        revenue_total=revenue_annotation("course_id"),
    ).prefetch_related(Prefetch("batches", queryset=Classes.objects.select_related("course", "roomOfClass")))


def student_detail_queryset(queryset):
    enrollments = Enrollment.objects.select_related("student", "course", "batch__course", "batch__roomOfClass")
    return queryset.select_related("user").prefetch_related(
        Prefetch("marks", queryset=Marks.objects.select_related("enrollment__batch", "enrollment__course")),
        Prefetch("attendances", queryset=Attendance.objects.select_related("student", "course", "class_fk", "teacher", "marked_by")),
        Prefetch("enrollments", queryset=enrollments.filter(active_enrollment_q()), to_attr="current_enrollment_rows"),
        Prefetch("enrollments", queryset=enrollments.exclude(active_enrollment_q()), to_attr="previous_enrollment_rows"),
    )
