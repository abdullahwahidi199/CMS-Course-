from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("app", "0035_billing_period_safety")]
    operations = [
        migrations.AddField(
            model_name="attendance",
            name="is_marked",
            field=models.BooleanField(default=True),
        ),
    ]
