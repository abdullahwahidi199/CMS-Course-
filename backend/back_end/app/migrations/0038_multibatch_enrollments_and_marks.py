from django.db import migrations, models
import django.db.models.deletion


def link_existing_marks(apps, schema_editor):
    Marks = apps.get_model("app", "Marks")
    Enrollment = apps.get_model("app", "Enrollment")
    database = schema_editor.connection.alias
    for mark in Marks.objects.using(database).filter(enrollment__isnull=True).iterator():
        candidates = Enrollment.objects.using(database).filter(student_id=mark.student_id, tenant_id=mark.tenant_id, batch__name=mark.className)
        if mark.exam_date:
            candidates = candidates.filter(enrollment_date__lte=mark.exam_date).filter(models.Q(completed_date__isnull=True) | models.Q(completed_date__gte=mark.exam_date))
        ids = list(candidates.values_list("pk", flat=True)[:2])
        if len(ids) == 1 and not Marks.objects.using(database).filter(enrollment_id=ids[0], exam_type=mark.exam_type).exists():
            Marks.objects.using(database).filter(pk=mark.pk).update(enrollment_id=ids[0])


class Migration(migrations.Migration):
    dependencies = [("app", "0037_teacher_default_permissions")]
    operations = [
        migrations.AddConstraint(model_name="enrollment", constraint=models.UniqueConstraint(fields=("student", "batch"), condition=models.Q(status__in=["active", "pending", "suspended"], is_archived=False), name="unique_open_student_batch")),
        migrations.AddField(model_name="marks", name="enrollment", field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT, related_name="marks", to="app.enrollment")),
        migrations.AlterUniqueTogether(name="marks", unique_together=set()),
        migrations.RunPython(link_existing_marks, migrations.RunPython.noop),
        migrations.AddConstraint(model_name="marks", constraint=models.UniqueConstraint(fields=("enrollment", "exam_type"), condition=models.Q(enrollment__isnull=False), name="unique_enrollment_exam_marks")),
    ]
