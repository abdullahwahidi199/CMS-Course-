from django.db.models import Q


def _lookup(prefix, field):
    return f"{prefix}__{field}" if prefix else field


def active_student_q(prefix=""):
    """Students who may participate in current academic and billing work."""
    return Q(
        **{
            _lookup(prefix, "is_active"): True,
            _lookup(prefix, "is_archived"): False,
            _lookup(prefix, "user__is_active"): True,
            _lookup(prefix, "user__is_deactivated"): False,
        }
    )


def active_enrollment_q(prefix=""):
    enrollment_prefix = f"{prefix}__" if prefix else ""
    student_prefix = f"{prefix}__student" if prefix else "student"
    return Q(
        **{
            f"{enrollment_prefix}status": "active",
            f"{enrollment_prefix}is_archived": False,
        }
    ) & active_student_q(student_prefix)


def is_active_student(student):
    user = getattr(student, "user", None)
    return bool(
        student
        and student.is_active
        and not student.is_archived
        and user
        and user.is_active
        and not user.is_deactivated
    )


def is_active_enrollment(enrollment):
    return bool(
        enrollment
        and enrollment.status == "active"
        and not enrollment.is_archived
        and is_active_student(enrollment.student)
    )
