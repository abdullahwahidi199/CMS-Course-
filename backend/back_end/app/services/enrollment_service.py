from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone

from app.models import Classes, Enrollment, EnrollmentBillingProfile, Submission
from app.services.billing_service import (
    billing_period_for_date, cancel_future_invoices, generate_invoice_for_profile,
    get_or_create_billing_profile, lock_billing_tenant,
)
from app.student_eligibility import is_active_student


OPEN_ENROLLMENT_STATUSES = (Enrollment.Status.ACTIVE, Enrollment.Status.PENDING, Enrollment.Status.SUSPENDED)
ACTIVE_BILLING_STATUSES = {
    Enrollment.Status.ACTIVE: EnrollmentBillingProfile.Status.ACTIVE,
    Enrollment.Status.PENDING: EnrollmentBillingProfile.Status.PAUSED,
    Enrollment.Status.SUSPENDED: EnrollmentBillingProfile.Status.PAUSED,
    Enrollment.Status.COMPLETED: EnrollmentBillingProfile.Status.CLOSED,
    Enrollment.Status.DROPPED: EnrollmentBillingProfile.Status.CLOSED,
    Enrollment.Status.TRANSFERRED: EnrollmentBillingProfile.Status.CLOSED,
    Enrollment.Status.CANCELLED: EnrollmentBillingProfile.Status.CLOSED,
    Enrollment.Status.ARCHIVED: EnrollmentBillingProfile.Status.CLOSED,
}


def validate_enrollment(*, tenant, student, batch, course=None, status=Enrollment.Status.ACTIVE, instance=None):
    if student.tenant_id != tenant.pk or batch.tenant_id != tenant.pk:
        raise ValidationError("Student and batch must belong to the same institution.")
    if status not in Enrollment.Status.values:
        raise ValidationError({"status": "Select a valid enrollment status."})
    course = course or batch.course
    if not course or course.tenant_id != tenant.pk or (batch.course_id and course.pk != batch.course_id):
        raise ValidationError({"course": "Course must match the selected batch and institution."})
    if status in OPEN_ENROLLMENT_STATUSES:
        if not is_active_student(student):
            raise ValidationError("Only active students can be enrolled in a batch.")
        if not batch.is_active or batch.is_archived or not course.is_active or course.is_archived:
            raise ValidationError({"batch": "Select an active batch and course."})
        duplicates = Enrollment.objects.filter(student=student, batch=batch, status__in=OPEN_ENROLLMENT_STATUSES, is_archived=False)
        if instance:
            duplicates = duplicates.exclude(pk=instance.pk)
        if duplicates.exists():
            raise ValidationError({"batch": "Student already has an active, pending, or suspended enrollment in this batch."})
    return course


def assign_existing_work(enrollment):
    for assignment in enrollment.batch.assignments.filter(tenant_id=enrollment.tenant_id, due_date__gte=enrollment.enrollment_date):
        Submission.objects.get_or_create(
            tenant_id=enrollment.tenant_id, student_id=enrollment.student_id, assignment=assignment,
            defaults={"enrollment": enrollment, "status": "pending"},
        )


@transaction.atomic
def create_enrollment(*, tenant, student, batch, course=None, enrollment_date=None, status=Enrollment.Status.ACTIVE, created_by=None, remarks=""):
    lock_billing_tenant(tenant.pk)
    if isinstance(batch, int):
        batch = Classes.objects.select_related("course").get(id=batch, tenant=tenant)
    course = validate_enrollment(tenant=tenant, student=student, batch=batch, course=course, status=status)
    enrollment = Enrollment.objects.create(
        tenant=tenant, created_by=created_by, student=student, batch=batch, course=course,
        enrollment_date=enrollment_date or timezone.localdate(), status=status, remarks=remarks, is_archived=status == Enrollment.Status.ARCHIVED,
    )
    profile = get_or_create_billing_profile(enrollment, user=created_by)
    if profile:
        profile.billing_status = ACTIVE_BILLING_STATUSES[status]
        if profile.billing_status == EnrollmentBillingProfile.Status.CLOSED:
            profile.billing_end_date = enrollment.enrollment_date
        profile.save(update_fields=["billing_status", "billing_end_date", "updated_at"])
    if status == Enrollment.Status.ACTIVE:
        assign_existing_work(enrollment)
    if status == Enrollment.Status.ACTIVE and profile:
        month, year, calendar = billing_period_for_date(tenant, enrollment.enrollment_date)
        generate_invoice_for_profile(profile=profile, month=month, year=year, period_calendar=calendar, user=created_by)
    return enrollment


@transaction.atomic
def transition_enrollment(enrollment, *, status, user=None, completed_date=None):
    lock_billing_tenant(enrollment.tenant_id)
    # Keep the row lock on the enrollment, not its nullable joined relations.
    enrollment = Enrollment.objects.select_for_update(of=("self",)).select_related("student__user", "batch__course", "course", "tenant").get(pk=enrollment.pk)
    validate_enrollment(tenant=enrollment.tenant, student=enrollment.student, batch=enrollment.batch, course=enrollment.course, status=status, instance=enrollment)
    effective_date = completed_date or enrollment.completed_date or timezone.localdate()
    if status not in OPEN_ENROLLMENT_STATUSES and effective_date < enrollment.enrollment_date:
        raise ValidationError({"completed_date": "End date cannot be before the enrollment date."})
    enrollment.status = status
    enrollment.is_archived = status == Enrollment.Status.ARCHIVED
    enrollment.completed_date = None if status in OPEN_ENROLLMENT_STATUSES else effective_date
    enrollment.save(update_fields=["status", "is_archived", "completed_date", "updated_at"])
    profile = getattr(enrollment, "billing_profile", None)
    if profile:
        profile.billing_status = ACTIVE_BILLING_STATUSES[status]
        profile.billing_end_date = effective_date if profile.billing_status == EnrollmentBillingProfile.Status.CLOSED else None
        profile.save(update_fields=["billing_status", "billing_end_date", "updated_at"])
    if status == Enrollment.Status.ACTIVE:
        assign_existing_work(enrollment)
    if status not in OPEN_ENROLLMENT_STATUSES:
        cancel_future_invoices(enrollment, as_of=effective_date, user=user)
    return enrollment


@transaction.atomic
def transfer_enrollment(enrollment, *, new_batch, user=None, remarks=""):
    lock_billing_tenant(enrollment.tenant_id)
    # Keep the row lock on the enrollment, not its nullable joined relations.
    enrollment = Enrollment.objects.select_for_update(of=("self",)).select_related("student__user", "batch", "tenant").get(pk=enrollment.pk)
    if enrollment.status != Enrollment.Status.ACTIVE or enrollment.is_archived:
        raise ValidationError("Only an active enrollment can be transferred.")
    if isinstance(new_batch, int):
        new_batch = Classes.objects.select_related("course").get(id=new_batch, tenant=enrollment.tenant)
    if new_batch.pk == enrollment.batch_id:
        raise ValidationError("Select a different batch for the transfer.")
    validate_enrollment(tenant=enrollment.tenant, student=enrollment.student, batch=new_batch)
    transition_enrollment(enrollment, status=Enrollment.Status.TRANSFERRED, user=user)
    return create_enrollment(
        tenant=enrollment.tenant, student=enrollment.student, batch=new_batch,
        enrollment_date=timezone.localdate(), created_by=user,
        remarks=remarks or f"Transferred from {enrollment.batch.name}",
    )
