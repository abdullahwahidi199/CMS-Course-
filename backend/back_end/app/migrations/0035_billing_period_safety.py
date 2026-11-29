from calendar import monthrange
from datetime import date
from django.db import migrations, models


def populate_periods(apps, schema_editor):
    from app.shamsi import shamsi_month_length, to_gregorian
    Invoice = apps.get_model("app", "Invoice")
    queryset = Invoice.objects.using(schema_editor.connection.alias)
    for invoice in queryset.iterator():
        month, year = invoice.billing_month, invoice.billing_year
        try:
            if 1200 <= year <= 1700:
                calendar = "shamsi"
                start = to_gregorian(year, month, 1)
                end = to_gregorian(year, month, shamsi_month_length(year, month))
            else:
                calendar = "gregorian"
                start, end = date(year, month, 1), date(year, month, monthrange(year, month)[1])
        except (TypeError, ValueError) as exc:
            raise RuntimeError(f"Invoice {invoice.pk} has an invalid billing period; review it before migrating.") from exc
        queryset.filter(pk=invoice.pk).update(period_calendar=calendar, period_start=start, period_end=end)


class Migration(migrations.Migration):
    dependencies = [("app", "0034_dedupe_roles_and_enforce_nullable_uniqueness")]
    operations = [
        migrations.AddField(model_name="invoice", name="period_calendar", field=models.CharField(blank=True, choices=[("gregorian", "Gregorian"), ("shamsi", "Shamsi")], default="", max_length=12)),
        migrations.AddField(model_name="invoice", name="period_start", field=models.DateField(blank=True, null=True)),
        migrations.AddField(model_name="invoice", name="period_end", field=models.DateField(blank=True, null=True)),
        migrations.AddField(model_name="payment", name="idempotency_key", field=models.UUIDField(blank=True, null=True, unique=True)),
        migrations.AddField(model_name="payment", name="request_fingerprint", field=models.CharField(blank=True, max_length=64)),
        migrations.RunPython(populate_periods, migrations.RunPython.noop),
        migrations.AddConstraint(model_name="invoice", constraint=models.UniqueConstraint(fields=("tenant", "enrollment", "period_start"), name="invoice_enrollment_period_unique")),
        migrations.AddConstraint(model_name="invoice", constraint=models.CheckConstraint(condition=models.Q(period_end__gte=models.F("period_start")), name="invoice_period_dates_valid")),
    ]
