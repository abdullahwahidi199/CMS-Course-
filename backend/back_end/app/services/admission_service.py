from django.db import transaction

from app.models import Classes, Enrollment
from app.services.enrollment_service import create_enrollment
from app.services.student_service import create_student


@transaction.atomic
def admit_student(
    *,
    tenant,
    created_by,
    student,
    account=None,
    academic=None,
):
    account = account or {}
    academic = academic or {}
    batch_ids = academic.get("batches") or [academic["batch"]]
    if len(batch_ids) != len(set(batch_ids)):
        from django.core.exceptions import ValidationError
        raise ValidationError("Select each batch only once.")
    batches = [Classes.objects.select_related("course").get(id=batch_id, tenant=tenant) for batch_id in batch_ids]
    student_obj = create_student(
        tenant=tenant,
        username=account.get("username"),
        password=account.get("password"),
        first_name=student.get("first_name", ""),
        last_name=student.get("last_name", ""),
        email=account.get("email", student.get("email", "")),
        phone=student.get("phone", account.get("phone", "")),
        f_name=student.get("guardian_name", ""),
        parent_mobile_number=student.get("parent_mobile_number", ""),
        address=student.get("address", ""),
        create_user=account.get("create_user", True),
    )
    enrollments = [
        create_enrollment(
            tenant=tenant, student=student_obj, batch=batch, course=batch.course,
            enrollment_date=academic.get("enrollment_date"),
            status=academic.get("status", Enrollment.Status.ACTIVE), created_by=created_by,
            remarks=academic.get("remarks", ""),
        )
        for batch in batches
    ]
    return student_obj, enrollments[0]
