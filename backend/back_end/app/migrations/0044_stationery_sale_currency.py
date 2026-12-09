from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('app', '0043_staff_user')]

    operations = [
        migrations.AddField(
            model_name='stationerypurchase', name='currency',
            field=models.CharField(blank=True, default='', max_length=3),
        ),
    ]
