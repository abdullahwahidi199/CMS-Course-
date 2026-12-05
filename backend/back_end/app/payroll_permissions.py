from rest_framework.permissions import BasePermission

from .rbac import can


class PayrollPermission(BasePermission):
    message = "You do not have permission to access this payroll operation."

    def has_permission(self, request, view):
        user = request.user
        if not user or not user.is_authenticated or not user.tenant_id or not user.is_active or user.is_deactivated:
            return False
        code = view.permission_map.get(view.action)
        if not code:
            return False
        codes = [code] if isinstance(code, str) else code
        return all(can(user, item if "." in item else f"payroll.{item}") for item in codes)
