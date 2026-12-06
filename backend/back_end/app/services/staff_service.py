"""Create and maintain a staff profile and its optional login together."""
from django.db import transaction
from rest_framework.exceptions import PermissionDenied, ValidationError

from app.models import Staff
from app.rbac import can, normalized_role_slug
from app.services.user_service import create_user_account, update_user_account


def _require(actor, permission):
    if not can(actor, permission):
        raise PermissionDenied(f"Permission required: {permission}.")


def _validate_role(role, tenant):
    if (not role or role.tenant_id != tenant.pk or not role.is_active or role.is_archived
            or normalized_role_slug(role) in {"super-admin", "teacher", "student"}):
        raise ValidationError({"account_role": "Select an active staff access role in your institution."})


@transaction.atomic
def save_staff(*, actor, staff=None, user_data=None, password=None, account_is_active=None, **details):
    if not actor.tenant_id:
        raise ValidationError({"detail": "Select an institution before creating staff."})
    if staff is None:
        staff = Staff(tenant=actor.tenant)
    else:
        # The login is nullable, so lock only the staff row on PostgreSQL.
        staff = Staff.objects.select_for_update(of=("self",)).select_related("user__role").get(
            pk=staff.pk, tenant_id=actor.tenant_id)
    user_data = user_data or {}
    user = staff.user
    username, role = user_data.get("username"), user_data.get("role")
    name = details.get("name", staff.name)
    first_name, _, last_name = name.partition(" ")
    contact = dict(email=details.get("email", staff.email) or "", first_name=first_name,
                   last_name=last_name, phone=details.get("phone_number", staff.phone_number))

    if not user and (user_data or password or account_is_active is not None):
        _require(actor, "users.create")
        missing = {key: "This field is required to create a login account."
                   for key, value in (("username", username), ("password", password), ("account_role", role))
                   if not value}
        if missing:
            raise ValidationError(missing)
        _validate_role(role, actor.tenant)
        user = create_user_account(tenant=actor.tenant, username=username, password=password, role=role, **contact)
        if account_is_active is False:
            user.is_active = False
            user.is_deactivated = True
            user.save(update_fields=["is_active", "is_deactivated"])
        staff.user = user
    elif user:
        if user.tenant_id != actor.tenant_id:
            raise ValidationError({"detail": "The linked account belongs to another institution."})
        if username is not None and username != user.username:
            _require(actor, "users.update")
        if password:
            _require(actor, "users.reset_password")
        if role is not None and role.pk != user.role_id:
            _require(actor, "users.assign_role")
            _validate_role(role, actor.tenant)
            user.role = role
        if account_is_active is not None and account_is_active != (user.is_active and not user.is_deactivated):
            _require(actor, "users.activate" if account_is_active else "users.deactivate")
        update_user_account(user, username=username, password=password, is_active=account_is_active, **contact)

    for field, value in details.items():
        setattr(staff, field, value)
    staff.save()
    return staff


@transaction.atomic
def delete_staff(*, actor, staff):
    staff = Staff.objects.select_for_update(of=("self",)).select_related("user").get(
        pk=staff.pk, tenant_id=actor.tenant_id)
    if hasattr(staff, "salary_profile"):
        raise ValidationError({"detail": "This employee has permanent salary history. End salary agreements and deactivate the salary profile instead."})
    if staff.user_id:
        _require(actor, "users.deactivate")
        # Retain account references in financial/audit history, but revoke login.
        staff.user.is_active = False
        staff.user.is_deactivated = True
        staff.user.save(update_fields=["is_active", "is_deactivated"])
    staff.delete()
