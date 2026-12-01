from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone

from app.models import Classes, Enrollment, PromotionHistory, Students
from app.services.billing_service import lock_billing_tenant
from app.services.enrollment_service import create_enrollment, transition_enrollment, validate_enrollment
from app.student_eligibility import active_enrollment_q, is_active_student


@transaction.atomic
def promote_student(student, new_batch, user=None, remarks="", promotion_date=None, source_enrollment=None):
    if isinstance(student, int):
        queryset = Students.objects.select_related("tenant", "user")
        if user and not user.is_super_admin:
            queryset = queryset.filter(tenant=user.tenant)
        student = queryset.get(id=student)
    if isinstance(new_batch, int):
        new_batch = Classes.objects.select_related("course", "tenant").get(id=new_batch, tenant=student.tenant)
    if not is_active_student(student):
        raise ValidationError("Inactive students cannot be promoted.")
    if new_batch.tenant_id != student.tenant_id:
        raise ValidationError("New batch must belong to the same tenant as the student.")
    lock_billing_tenant(student.tenant_id)
    # Related nullable rows must not be locked by PostgreSQL.
    active_enrollments = Enrollment.objects.select_for_update(of=("self",)).filter(active_enrollment_q(), student=student, tenant=student.tenant).select_related("batch", "course")
    if source_enrollment is not None:
        source_id = getattr(source_enrollment, "pk", source_enrollment)
        old_enrollment = active_enrollments.filter(pk=source_id).first()
        if not old_enrollment:
            raise ValidationError({"source_enrollment": "Select an active enrollment belonging to this student."})
    else:
        candidates = list(active_enrollments[:2])
        if not candidates:
            raise ValidationError("Student has no active enrollment to promote.")
        if len(candidates) > 1:
            raise ValidationError({"source_enrollment": "Student attends multiple batches. Select the enrollment to promote."})
        old_enrollment = candidates[0]
    if old_enrollment.batch_id == new_batch.pk:
        raise ValidationError("Student cannot be promoted to the same batch.")
    target_course = validate_enrollment(tenant=student.tenant, student=student, batch=new_batch, course=new_batch.course or old_enrollment.course)
    effective_date = promotion_date or timezone.localdate()
    if effective_date < old_enrollment.enrollment_date:
        raise ValidationError({"promotion_date": "Promotion date cannot be before the enrollment date."})
    transition_enrollment(old_enrollment, status=Enrollment.Status.TRANSFERRED, completed_date=effective_date, user=user)
    new_enrollment = create_enrollment(
        tenant=student.tenant, created_by=user, student=student, batch=new_batch, course=target_course,
        enrollment_date=effective_date, remarks=remarks or f"Promoted from {old_enrollment.batch.name}",
    )
    promotion = PromotionHistory.objects.create(
        tenant=student.tenant, student=student, old_enrollment=old_enrollment, new_enrollment=new_enrollment,
        old_class=old_enrollment.batch, new_class=new_batch, promotion_date=effective_date, promoted_by=user, remarks=remarks,
    )
    return new_enrollment, promotion
