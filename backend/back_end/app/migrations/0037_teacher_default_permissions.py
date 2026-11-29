from django.db import migrations


# Initial teaching access is added to existing roles without removing extra grants.
TEACHER_PERMISSION_CODES = (
    "dashboard.view",
    "students.view",
    "attendance.view",
    "attendance.create",
    "attendance.update",
    "attendance.mark",
    "courses.view",
    "batches.view",
    "assessments.view",
    "assessments.create",
    "assessments.update",
    "assessments.publish",
    "assessments.grade",
    "reports.view",
    "notifications.view",
    "notifications.update",
)


def initialize_teacher_roles(apps, schema_editor):
    Tenant = apps.get_model("app", "Tenant")
    Role = apps.get_model("app", "Role")
    Permission = apps.get_model("app", "RBACPermission")
    database = schema_editor.connection.alias
    permissions = []
    for code in TEACHER_PERMISSION_CODES:
        module, action = code.split(".", 1)
        permission, _ = Permission.objects.using(database).get_or_create(
            code=code,
            defaults={"module": module, "action": action, "label": f"{module.title()} {action.title()}"},
        )
        permissions.append(permission.pk)

    for tenant_id in Tenant.objects.using(database).values_list("pk", flat=True).iterator():
        Role.objects.using(database).get_or_create(
            tenant_id=tenant_id,
            slug="teacher",
            defaults={
                "name": "Teacher",
                "is_system": True,
                "default_dashboard": "/teacher/dashboard",
                "description": "Default role for teacher accounts. Permissions can be customized.",
            },
        )

    # Seed every Teacher role additively, including configured and legacy roles.
    # Account links and existing grants stay intact. Later checkbox choices persist.
    for role in Role.objects.using(database).filter(slug="teacher").iterator():
        role.permissions.add(*permissions)


class Migration(migrations.Migration):
    dependencies = [("app", "0036_attendance_marked_state")]
    operations = [migrations.RunPython(initialize_teacher_roles, migrations.RunPython.noop)]
