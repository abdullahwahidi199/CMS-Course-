"""Shared payroll validation; all amounts use Decimal and ROUND_HALF_UP."""
from datetime import date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from hashlib import sha256
import json

from django.db import transaction
from rest_framework.exceptions import PermissionDenied, ValidationError

from ..models import Tenant, PayrollAuditEvent
from ..rbac import can
from .billing_service import period_start_date, period_end_date, validate_period

ZERO = Decimal("0.00")
CENT = Decimal("0.01")
LOCKED = {"approved", "partially_paid", "paid", "cancelled"}


def amount(value):
    try:
        result = Decimal(str(value))
        if not result.is_finite() or abs(result) > Decimal("9999999999.99"):
            raise ValueError()
        return result.quantize(CENT, rounding=ROUND_HALF_UP)
    except (InvalidOperation, TypeError, ValueError):
        raise ValidationError("A finite monetary amount within the supported range is required.")


def fail(message):
    raise ValidationError(message)


def authorize(actor, tenant_id, permission):
    if not actor or not actor.is_authenticated or not actor.tenant_id or actor.tenant_id != tenant_id:
        raise PermissionDenied("This financial record does not belong to your institution.")
    code = permission if "." in permission else f"payroll.{permission}"
    if not can(actor, code):
        raise PermissionDenied(f"Permission required: {code}.")


def lock_tenant(tenant_id):
    if not tenant_id:
        fail("An institution is required.")
    # Same tenant lock as fee collection: serialize all related financial writes.
    Tenant.objects.select_for_update().get(pk=tenant_id)


def period(month, year, calendar):
    try:
        month, year, calendar = validate_period(month, year, calendar)
        return month, year, calendar, period_start_date(month, year, calendar), period_end_date(month, year, calendar)
    except ValueError as exc:
        fail(str(exc))


def canonical(value):
    return json.loads(json.dumps(value, sort_keys=True, default=str))


def fingerprint(value):
    return sha256(json.dumps(canonical(value), sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def audit(actor, profile, action, *, payroll=None, reason="", data=None):
    return PayrollAuditEvent.objects.create(
        tenant_id=profile.tenant_id, created_by=actor, profile=profile, payroll=payroll,
        action=action, reason=reason, data=canonical(data or {}),
    )


def require_reason(reason):
    if not str(reason or "").strip():
        fail("A reason is required for an auditable financial operation.")
    return str(reason).strip()


def overlaps(queryset, start, end):
    from django.db.models import Q
    return queryset.filter(effective_from__lte=end).filter(Q(effective_to__isnull=True) | Q(effective_to__gte=start))
