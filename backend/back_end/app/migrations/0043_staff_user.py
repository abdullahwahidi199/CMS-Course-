import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("app", "0042_payroll_total_constraints"),
    ]

    operations = [
        migrations.AddField(
            model_name="staff",
            name="user",
            field=models.OneToOneField(blank=True, null=True,
                on_delete=django.db.models.deletion.SET_NULL, related_name="staff_profile",
                to=settings.AUTH_USER_MODEL),
        ),
    ]
