from django.db import migrations

ACTIONS = ["view", "create_agreements", "update_agreements", "generate", "review", "approve",
           "pay", "manage_advances", "manage_adjustments", "allocate_collections",
           "correct", "reports", "export", "print"]


def seed_payroll_permissions(apps, schema_editor):
    Permission = apps.get_model("app", "RBACPermission")
    Role = apps.get_model("app", "Role")
    permissions = []
    for action in ACTIONS:
        permission, _ = Permission.objects.get_or_create(
            code=f"payroll.{action}",
            defaults={"module": "payroll", "action": action, "label": f"Payroll {action.replace('_', ' ').title()}"},
        )
        permissions.append(permission)
    # Custom role grants remain untouched. Only built-in administrators gain the module.
    for role in Role.objects.filter(is_system=True, slug__in=["admin", "super-admin", "super_admin"]):
        role.permissions.add(*permissions)


class Migration(migrations.Migration):
    dependencies = [("app", "0039_collection_based_payroll")]
    operations = [migrations.RunPython(seed_payroll_permissions, migrations.RunPython.noop)]
