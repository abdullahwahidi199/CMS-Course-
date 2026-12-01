from datetime import date
from decimal import Decimal
from importlib import import_module
from types import SimpleNamespace
from unittest.mock import patch

from django.apps import apps
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.db.backends.postgresql.base import DatabaseWrapper as PostgreSQLDatabaseWrapper
from django.db.models.query import QuerySet
from django.test import TestCase
from rest_framework.test import APIClient

from .enterprise_services import generate_monthly_invoices, save_assessment_result
from .models import (
    Assessment, AssessmentResult, Attendance, Classes, Course, Enrollment,
    EnrollmentBillingProfile, FeePlan, Invoice, Marks, PromotionHistory, Role,
    Students, Submission, Teachers, Tenant, User,
)
from .rbac import seed_permissions_and_roles
from .services.enrollment_service import create_enrollment, transfer_enrollment, transition_enrollment
from .services.promotion_service import promote_student


class MultipleBatchEnrollmentTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.tenant = Tenant.objects.create(name="Multi batch school", notification_settings={"calendar_settings": {"default_calendar": "gregorian"}})
        seed_permissions_and_roles(cls.tenant)
        cls.admin = User.objects.create(username="multi-admin", tenant=cls.tenant, role=Role.objects.get(tenant=cls.tenant, slug="admin"))
        cls.assessment_teacher_user = User.objects.create(username="multi-assessment-teacher", tenant=cls.tenant, role=Role.objects.get(tenant=cls.tenant, slug="teacher"))
        cls.assessment_teacher = Teachers.objects.create(tenant=cls.tenant, user=cls.assessment_teacher_user, full_name="Exam Teacher", phone_number="123", email_address="exam@test.local", subject="English")
        cls.student_user = User.objects.create(username="multi-student", tenant=cls.tenant, role=Role.objects.get(tenant=cls.tenant, slug="student"))
        cls.student = Students.objects.create(tenant=cls.tenant, user=cls.student_user, name="Multi Student", f_name="Parent", parent_mobile_number="123", address="Address")
        cls.english = Course.objects.create(tenant=cls.tenant, name="English", code="ENG")
        cls.science = Course.objects.create(tenant=cls.tenant, name="Science", code="SCI")
        cls.first = Classes.objects.create(tenant=cls.tenant, course=cls.english, name="Starter", startDate=date(2026, 1, 1), endDate=date(2026, 12, 31))
        cls.second = Classes.objects.create(tenant=cls.tenant, course=cls.science, name="Starter", startDate=date(2026, 1, 1), endDate=date(2026, 12, 31))
        cls.target = Classes.objects.create(tenant=cls.tenant, course=cls.english, name="Advanced", startDate=date(2026, 1, 1), endDate=date(2026, 12, 31))
        FeePlan.objects.create(tenant=cls.tenant, course=cls.english, monthly_fee=100)
        FeePlan.objects.create(tenant=cls.tenant, course=cls.science, monthly_fee=200)
        cls.enrollment = create_enrollment(tenant=cls.tenant, student=cls.student, batch=cls.first, enrollment_date=date(2026, 1, 1), created_by=cls.admin)

    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(self.admin)

    def add_second(self):
        return create_enrollment(tenant=self.tenant, student=self.student, batch=self.second, enrollment_date=date(2026, 1, 1), created_by=self.admin)

    def rows(self, response):
        self.assertEqual(response.status_code, 200, response.data)
        return response.data if isinstance(response.data, list) else response.data["results"]

    def assessment(self, batch=None, **changes):
        batch = batch or self.first
        return Assessment.objects.create(tenant=self.tenant, course=batch.course, batch=batch, teacher=self.assessment_teacher, assessment_type="quiz", title="Batch exam", maximum_marks=100, passing_marks=50, assessment_date=date(2026, 7, 1), status="published", **changes)

    def mark_payload(self, enrollment, **changes):
        return {"student": self.student.pk, "enrollment": enrollment.pk, "exam_type": "quiz", "marks_obtained": 80, "total_marks": 100, **changes}

    def test_adding_second_batch_keeps_identity_and_first_billing(self):
        original_invoice = Invoice.objects.get(enrollment=self.enrollment)
        response = self.client.post("/api/enrollments/", {"student": self.student.pk, "batch": self.second.pk, "enrollment_date": "2026-01-01"}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["course"], self.science.pk)
        self.enrollment.refresh_from_db()
        original_invoice.refresh_from_db()
        self.assertEqual(self.enrollment.status, "active")
        self.assertEqual(original_invoice.balance, Decimal("100"))
        self.assertEqual(Invoice.objects.get(enrollment_id=response.data["id"]).balance, Decimal("200"))
        self.assertEqual(Students.objects.count(), 1)
        self.assertEqual(EnrollmentBillingProfile.objects.count(), 2)
        detail = self.client.get(f"/api/students/{self.student.pk}/")
        self.assertEqual({item["batch"] for item in detail.data["current_enrollments"]}, {self.first.pk, self.second.pk})

    def test_duplicate_open_enrollments_are_rejected_for_all_open_statuses(self):
        for status in ["active", "pending", "suspended"]:
            response = self.client.post("/api/enrollments/", {"student": self.student.pk, "batch": self.first.pk, "status": status}, format="json")
            self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(Enrollment.objects.count(), 1)
        self.assertEqual(Invoice.objects.count(), 1)

    def test_database_prevents_duplicate_open_enrollment(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            Enrollment.objects.create(tenant=self.tenant, student=self.student, batch=self.first, course=self.english)

    def test_bulk_enrollment_is_atomic_even_for_repeated_new_batch(self):
        response = self.client.post("/api/enrollments/", [{"student": self.student.pk, "batch": self.second.pk}] * 2, format="json")
        self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(Enrollment.objects.count(), 1)
        self.assertEqual(Invoice.objects.count(), 1)
        self.assertEqual(EnrollmentBillingProfile.objects.count(), 1)

    def test_bulk_add_can_enroll_in_two_different_batches(self):
        response = self.client.post("/api/enrollments/", [{"student": self.student.pk, "batch": batch.pk} for batch in [self.second, self.target]], format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(len(response.data), 2)
        self.assertEqual(Enrollment.objects.filter(status="active").count(), 3)

    def test_course_mismatch_and_foreign_batch_are_rejected(self):
        response = self.client.post("/api/enrollments/", {"student": self.student.pk, "batch": self.second.pk, "course": self.english.pk}, format="json")
        self.assertEqual(response.status_code, 400, response.data)
        other_tenant = Tenant.objects.create(name="Other school")
        foreign = Classes.objects.create(tenant=other_tenant, name="Foreign", startDate=date(2026, 1, 1), endDate=date(2026, 12, 31))
        response = self.client.post("/api/enrollments/", {"student": self.student.pk, "batch": foreign.pk}, format="json")
        self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(Enrollment.objects.count(), 1)

    def test_inactive_batch_cannot_be_added(self):
        self.second.is_archived = True
        self.second.save()
        response = self.client.post("/api/enrollments/", {"student": self.student.pk, "batch": self.second.pk}, format="json")
        self.assertEqual(response.status_code, 400, response.data)

    def test_promotion_requires_source_when_student_has_multiple_batches(self):
        self.add_second()
        response = self.client.post("/api/promotions/", {"student": self.student.pk, "new_batch": self.target.pk}, format="json")
        self.assertEqual(response.status_code, 400, response.data)
        self.assertIn("source_enrollment", response.data)
        self.assertEqual(Enrollment.objects.filter(status="active").count(), 2)
        self.assertFalse(PromotionHistory.objects.exists())

    def test_promotion_only_transfers_source_and_its_future_billing(self):
        second = self.add_second()
        future = generate_monthly_invoices(tenant=self.tenant, month=12, year=2026, user=self.admin)
        self.assertEqual(len(future), 2)
        source_future = Invoice.objects.get(enrollment=self.enrollment, billing_month=12)
        second_future = Invoice.objects.get(enrollment=second, billing_month=12)
        result = self.client.post("/api/promotions/", {"student": self.student.pk, "source_enrollment": self.enrollment.pk, "new_batch": self.target.pk, "promotion_date": "2026-07-01"}, format="json")
        self.assertEqual(result.status_code, 201, result.data)
        self.enrollment.refresh_from_db(); second.refresh_from_db(); source_future.refresh_from_db(); second_future.refresh_from_db()
        self.assertEqual(self.enrollment.status, "transferred")
        self.assertEqual(self.enrollment.completed_date, date(2026, 7, 1))
        self.assertEqual(second.status, "active")
        self.assertEqual(second.billing_profile.billing_status, "active")
        self.assertEqual(source_future.status, "cancelled")
        self.assertNotEqual(second_future.status, "cancelled")
        self.assertEqual(result.data["promotion"]["old_enrollment"], self.enrollment.pk)

    def with_postgres_enrollment_lock_checks(self, operation):
        # Compile the real service queries for PostgreSQL, even when the test DB is SQLite.
        # No PostgreSQL connection is opened or student data changed outside the test DB.
        postgres = PostgreSQLDatabaseWrapper({"NAME": "promotion_lock_compilation"})
        statements = []
        fetch_all = QuerySet._fetch_all

        def capture_enrollment_locks(queryset):
            if queryset.model is Enrollment and queryset.query.select_for_update and queryset.query.select_related:
                sql, _ = queryset.query.get_compiler(connection=postgres).as_sql()
                statements.append(sql)
            return fetch_all(queryset)

        with patch.object(postgres, "get_autocommit", return_value=False), patch.object(QuerySet, "_fetch_all", capture_enrollment_locks):
            result = operation()

        self.assertTrue(statements, "Expected the service to lock enrollment rows.")
        for sql in statements:
            self.assertRegex(sql, r'FOR UPDATE OF "app_enrollment"\s*$', "Related nullable rows must not be locked.")
        return result

    def test_promotion_locks_allow_a_batch_without_a_course(self):
        self.first.course = None
        self.first.save(update_fields=["course"])
        new_enrollment, _ = self.with_postgres_enrollment_lock_checks(
            lambda: promote_student(self.student, self.target, user=self.admin, source_enrollment=self.enrollment, promotion_date=date(2026, 7, 1))
        )
        self.enrollment.refresh_from_db()
        self.assertEqual(self.enrollment.status, Enrollment.Status.TRANSFERRED)
        self.assertEqual(new_enrollment.course, self.english)
        self.assertEqual(new_enrollment.batch, self.target)

    def test_transfer_locks_allow_nullable_related_rows(self):
        other = self.add_second()
        new_enrollment = self.with_postgres_enrollment_lock_checks(
            lambda: transfer_enrollment(self.enrollment, new_batch=self.target, user=self.admin)
        )
        other.refresh_from_db()
        self.assertEqual(new_enrollment.batch, self.target)
        self.assertEqual(other.status, Enrollment.Status.ACTIVE)

    def test_cross_course_promotion_keeps_other_enrollment_and_billing(self):
        other = self.add_second()
        self.target.course = self.science
        self.target.save(update_fields=["course"])
        original_invoice = Invoice.objects.get(enrollment=self.enrollment)
        generate_monthly_invoices(tenant=self.tenant, month=12, year=2026, user=self.admin)
        source_future = Invoice.objects.get(enrollment=self.enrollment, billing_month=12)
        other_future = Invoice.objects.get(enrollment=other, billing_month=12)

        result = self.with_postgres_enrollment_lock_checks(
            lambda: self.client.post("/api/promotions/", {
                "student": self.student.pk,
                "source_enrollment": self.enrollment.pk,
                "new_batch": self.target.pk,
                "promotion_date": "2026-07-01",
            }, format="json")
        )
        self.assertEqual(result.status_code, 201, result.data)
        self.enrollment.refresh_from_db()
        other.refresh_from_db()
        original_invoice.refresh_from_db()
        source_future.refresh_from_db()
        other_future.refresh_from_db()
        new_enrollment = Enrollment.objects.get(pk=result.data["new_enrollment"]["id"])
        self.assertEqual(self.enrollment.status, Enrollment.Status.TRANSFERRED)
        self.assertEqual(self.enrollment.course, self.english)
        self.assertEqual(new_enrollment.course, self.science)
        self.assertEqual(new_enrollment.batch, self.target)
        self.assertEqual(new_enrollment.status, Enrollment.Status.ACTIVE)
        self.assertEqual(other.status, Enrollment.Status.ACTIVE)
        self.assertEqual(other.billing_profile.billing_status, EnrollmentBillingProfile.Status.ACTIVE)
        self.assertEqual(source_future.status, Invoice.Status.CANCELLED)
        self.assertNotEqual(original_invoice.status, Invoice.Status.CANCELLED)
        self.assertNotEqual(other_future.status, Invoice.Status.CANCELLED)
        self.assertEqual(other_future.balance, Decimal("200"))
        self.assertEqual(Invoice.objects.get(enrollment=new_enrollment).balance, Decimal("200"))
        promotion = PromotionHistory.objects.get(pk=result.data["promotion"]["id"])
        self.assertEqual(promotion.old_enrollment, self.enrollment)
        self.assertEqual(promotion.new_enrollment, new_enrollment)

    def test_promotion_to_another_enrolled_batch_is_rejected_without_changes(self):
        second = self.add_second()
        with self.assertRaises(ValidationError):
            promote_student(self.student, self.second, user=self.admin, source_enrollment=self.enrollment)
        self.assertEqual(Enrollment.objects.filter(status="active").count(), 2)
        self.assertEqual(second.billing_profile.billing_status, "active")

    def test_invalid_promotion_source_cannot_change_other_enrollments(self):
        self.add_second()
        response = self.client.post("/api/promotions/", {"student": self.student.pk, "source_enrollment": 999999, "new_batch": self.target.pk}, format="json")
        self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(Enrollment.objects.filter(status="active").count(), 2)

    def test_completing_one_enrollment_preserves_other_enrollment_and_history(self):
        second = self.add_second()
        response = self.client.patch(f"/api/enrollments/{self.enrollment.pk}/", {"status": "completed"}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.enrollment.refresh_from_db(); second.refresh_from_db()
        self.assertEqual(self.enrollment.billing_profile.billing_status, "closed")
        self.assertEqual(second.status, "active")
        self.assertEqual(second.billing_profile.billing_status, "active")
        detail = self.client.get(f"/api/students/{self.student.pk}/")
        self.assertEqual([row["id"] for row in detail.data["current_enrollments"]], [second.pk])
        self.assertEqual([row["id"] for row in detail.data["previous_enrollments"]], [self.enrollment.pk])

    def test_batch_identity_cannot_be_reassigned_by_patch(self):
        response = self.client.patch(f"/api/enrollments/{self.enrollment.pk}/", {"batch": self.second.pk}, format="json")
        self.assertEqual(response.status_code, 400, response.data)
        self.enrollment.refresh_from_db()
        self.assertEqual(self.enrollment.batch_id, self.first.pk)

    def test_reenrollment_keeps_old_records_and_blocks_reactivating_duplicate(self):
        transition_enrollment(self.enrollment, status="completed")
        new = create_enrollment(tenant=self.tenant, student=self.student, batch=self.first, created_by=self.admin)
        response = self.client.patch(f"/api/enrollments/{self.enrollment.pk}/", {"status": "active"}, format="json")
        self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(Enrollment.objects.filter(batch=self.first).count(), 2)
        self.assertEqual(new.status, "active")

    def test_enrollment_filters_are_applied_to_same_record(self):
        second = self.add_second()
        rows = self.rows(self.client.get("/api/enrollments/", {"batch": self.second.pk, "student": self.student.pk, "operational": 1}))
        self.assertEqual([row["id"] for row in rows], [second.pk])
        response = self.client.get("/api/students/", {"batch": self.first.pk, "course": self.science.pk})
        self.assertEqual(self.rows(response), [])

    def test_billing_totals_do_not_multiply_with_multiple_matching_enrollments(self):
        create_enrollment(tenant=self.tenant, student=self.student, batch=self.target, enrollment_date=date(2026, 1, 1), created_by=self.admin)
        self.add_second()
        response = self.client.get("/api/students/", {"course": self.english.pk})
        rows = self.rows(response)
        self.assertEqual(len(rows), 1)
        self.assertEqual(Decimal(str(rows[0]["billing_total"])), Decimal("400"))
        transition_enrollment(self.enrollment, status="completed")
        rows = self.rows(self.client.get("/api/students/"))
        self.assertEqual(Decimal(str(rows[0]["billing_outstanding"])), Decimal("400"))

    def test_admission_creates_one_student_with_multiple_enrollments(self):
        response = self.client.post("/api/admissions/", {"student": {"first_name": "New", "last_name": "Student"}, "account": {"username": "new-multi", "password": "New-student-123"}, "academic": {"batches": [self.first.pk, self.second.pk], "enrollment_date": "2026-01-01"}}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        student_id = response.data["student"]["id"]
        self.assertEqual(len(response.data["enrollments"]), 2)
        self.assertEqual(Invoice.objects.filter(student_id=student_id).count(), 2)
        self.assertEqual(User.objects.filter(username="new-multi").count(), 1)

    def test_multibatch_admission_rolls_back_all_records_on_invalid_batch(self):
        self.second.is_active = False
        self.second.save()
        response = self.client.post("/api/admissions/", {"student": {"first_name": "New", "last_name": "Student"}, "account": {"username": "invalid-multi", "password": "New-student-123"}, "academic": {"batches": [self.first.pk, self.second.pk]}}, format="json")
        self.assertEqual(response.status_code, 400, response.data)
        self.assertFalse(User.objects.filter(username="invalid-multi").exists())
        self.assertEqual(Students.objects.count(), 1)
        self.assertEqual(Invoice.objects.count(), 1)

    def test_marks_for_identically_named_batches_use_enrollment_identity(self):
        second = self.add_second()
        for enrollment, obtained in [(self.enrollment, 85), (second, 25)]:
            response = self.client.post("/api/marks/", self.mark_payload(enrollment, marks_obtained=obtained), format="json")
            self.assertEqual(response.status_code, 201, response.data)
            self.assertEqual(response.data["batch"], enrollment.batch_id)
        first_marks = self.rows(self.client.get("/api/marks/", {"class_id": self.first.pk}))
        second_marks = self.rows(self.client.get("/api/marks/", {"class_id": self.second.pk}))
        self.assertEqual([row["marks_obtained"] for row in first_marks], [85])
        self.assertEqual([row["marks_obtained"] for row in second_marks], [25])
        repeated = self.client.post("/api/marks/", self.mark_payload(self.enrollment), format="json")
        self.assertEqual(repeated.status_code, 400, repeated.data)

    def test_legacy_mark_request_requires_enrollment_when_batch_names_are_ambiguous(self):
        self.add_second()
        payload = self.mark_payload(self.enrollment, className="Starter")
        del payload["enrollment"]
        response = self.client.post("/api/marks/", payload, format="json")
        self.assertEqual(response.status_code, 400, response.data)
        self.assertIn("enrollment", response.data)

    def test_teacher_marks_are_scoped_to_the_enrolled_batch(self):
        second = self.add_second()
        teacher_user = User.objects.create(username="multi-teacher", tenant=self.tenant, role=Role.objects.get(tenant=self.tenant, slug="teacher"))
        teacher = Teachers.objects.create(tenant=self.tenant, user=teacher_user, full_name="Teacher", phone_number="123", email_address="teacher@test.local", subject="English")
        self.first.teachers.add(teacher)
        mark = Marks.objects.create(tenant=self.tenant, student=self.student, enrollment=second, className=self.second.name, exam_type="quiz", marks_obtained=40, total_marks=100)
        self.client.force_authenticate(teacher_user)
        response = self.client.post("/api/marks/", self.mark_payload(second, exam_type="final"), format="json")
        self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(self.rows(self.client.get("/api/marks/")), [])
        response = self.client.patch(f"/api/marks/{mark.pk}/", {"marks_obtained": 99}, format="json")
        self.assertEqual(response.status_code, 404, response.data)
        response = self.client.post("/api/marks/", self.mark_payload(self.enrollment), format="json")
        self.assertEqual(response.status_code, 201, response.data)

    def test_attendance_for_same_student_on_same_day_is_independent_per_batch(self):
        second = self.add_second()
        for enrollment, status in [(self.enrollment, "present"), (second, "absent")]:
            session = self.client.post("/api/attendance-sessions/open/", {"batch": enrollment.batch_id, "date": "2026-07-01"}, format="json")
            self.assertIn(session.status_code, [200, 201], session.data)
            self.assertEqual(len(session.data["records"]), 1)
            record = session.data["records"][0]
            self.assertEqual(Attendance.objects.get(pk=record["id"]).enrollment_id, enrollment.pk)
            response = self.client.post(f"/api/attendance-sessions/{session.data['id']}/mark/", {"records": [{"id": record["id"], "status": status}]}, format="json")
            self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(Attendance.objects.filter(student=self.student, date=date(2026, 7, 1)).count(), 2)
        self.assertEqual(Attendance.objects.get(enrollment=self.enrollment).status, "present")
        self.assertEqual(Attendance.objects.get(enrollment=second).status, "absent")

    def test_batch_summary_does_not_mix_attendance_or_exam_marks(self):
        second = self.add_second()
        for enrollment, status, obtained in [(self.enrollment, "present", 90), (second, "absent", 20)]:
            Attendance.objects.create(tenant=self.tenant, student=self.student, enrollment=enrollment, class_fk=enrollment.batch, course=enrollment.course, date=date(2026, 7, 1), status=status, is_present=status == "present")
            Marks.objects.create(tenant=self.tenant, student=self.student, enrollment=enrollment, className=enrollment.batch.name, exam_type="quiz", marks_obtained=obtained, total_marks=100)
        first = self.rows(self.client.get(f"/api/students/by-class/{self.first.pk}/", {"summary": 1}))[0]
        other = self.rows(self.client.get(f"/api/students/by-class/{self.second.pk}/", {"summary": 1}))[0]
        self.assertEqual((first["attendance_percentage"], first["performance_average"]), (100, 90))
        self.assertEqual((other["attendance_percentage"], other["performance_average"]), (0, 20))

    def test_assessments_and_exams_stay_attached_to_each_enrollment(self):
        second = self.add_second()
        first_exam = self.assessment(self.first)
        second_exam = self.assessment(self.second)
        for assessment, enrollment, obtained in [(first_exam, self.enrollment, 90), (second_exam, second, 60)]:
            response = self.client.post(f"/api/v1/assessments/{assessment.pk}/bulk-results/", {"results": [{"enrollment": enrollment.pk, "marks_obtained": obtained}]}, format="json")
            self.assertEqual(response.status_code, 200, response.data)
        response = self.client.post(f"/api/v1/assessments/{first_exam.pk}/bulk-results/", {"results": [{"enrollment": second.pk, "marks_obtained": 100}]}, format="json")
        self.assertEqual(response.status_code, 404, response.data)
        self.assertEqual(AssessmentResult.objects.get(assessment=first_exam).marks_obtained, 90)
        self.assertEqual(AssessmentResult.objects.get(assessment=second_exam).marks_obtained, 60)

    def test_student_cannot_see_other_batch_exam_in_same_course(self):
        self.add_second()
        own = self.assessment(self.first)
        other = self.assessment(self.target)
        course_wide = Assessment.objects.create(tenant=self.tenant, course=self.english, teacher=self.assessment_teacher, assessment_type="quiz", title="Course exam", maximum_marks=100, passing_marks=50, assessment_date=date(2026, 7, 1), status="scheduled")
        self.client.force_authenticate(self.student_user)
        response = self.client.get("/api/student/assessments/")
        self.assertEqual(response.status_code, 200, response.data)
        ids = {row["id"] for row in response.data["assessments"]}
        self.assertIn(own.pk, ids)
        self.assertIn(course_wide.pk, ids)
        self.assertNotIn(other.pk, ids)

    def test_course_wide_assessment_rejects_enrollment_from_different_course(self):
        second = self.add_second()
        assessment = Assessment.objects.create(tenant=self.tenant, course=self.english, teacher=self.assessment_teacher, assessment_type="quiz", title="Course exam", maximum_marks=100, passing_marks=50, assessment_date=date(2026, 7, 1))
        with self.assertRaisesMessage(ValueError, "assessment course"):
            save_assessment_result(assessment=assessment, enrollment=second, marks_obtained=70, user=self.admin)
        response = self.client.post("/api/v1/assessment-results/", {"assessment": assessment.pk, "enrollment": second.pk, "marks_obtained": 70}, format="json")
        self.assertEqual(response.status_code, 400, response.data)
        self.assertFalse(AssessmentResult.objects.exists())

    def test_assignment_submissions_use_the_selected_batch_enrollment(self):
        second = self.add_second()
        response = self.client.post("/api/assignments/", {"class_assigned": self.second.pk, "title": "Science work", "discription": "Work", "due_date": "2026-12-01", "total_marks": 100}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        submission = Submission.objects.get(assignment_id=response.data["id"], student=self.student)
        self.assertEqual(submission.enrollment_id, second.pk)
        self.assertFalse(Submission.objects.filter(enrollment=self.enrollment).exists())

    def test_promotion_preserves_source_attendance_marks_and_assessments(self):
        self.add_second()
        exam = self.assessment()
        result = save_assessment_result(assessment=exam, enrollment=self.enrollment, marks_obtained=80, user=self.admin)
        mark = Marks.objects.create(tenant=self.tenant, student=self.student, enrollment=self.enrollment, className=self.first.name, exam_type="quiz", marks_obtained=75, total_marks=100)
        attendance = Attendance.objects.create(tenant=self.tenant, student=self.student, enrollment=self.enrollment, class_fk=self.first, course=self.english, date=date(2026, 6, 1), status="present", is_present=True)
        promote_student(self.student, self.target, user=self.admin, source_enrollment=self.enrollment, promotion_date=date(2026, 7, 1))
        result.refresh_from_db(); mark.refresh_from_db(); attendance.refresh_from_db()
        self.assertEqual({result.enrollment_id, mark.enrollment_id, attendance.enrollment_id}, {self.enrollment.pk})
        detail = self.client.get(f"/api/students/{self.student.pk}/")
        self.assertEqual(len(detail.data["current_enrollments"]), 2)
        self.assertEqual(detail.data["marks"][0]["enrollment"], self.enrollment.pk)
        self.client.force_authenticate(self.student_user)
        response = self.client.get("/api/student/assessments/")
        self.assertIn(exam.pk, {row["id"] for row in response.data["assessments"]})

    def test_mark_migration_only_links_unambiguous_enrollments(self):
        migration = import_module("app.migrations.0038_multibatch_enrollments_and_marks")
        editor = SimpleNamespace(connection=SimpleNamespace(alias="default"))
        unambiguous = Marks.objects.create(tenant=self.tenant, student=self.student, className="Starter", exam_type="quiz", marks_obtained=80, total_marks=100)
        migration.link_existing_marks(apps, editor)
        unambiguous.refresh_from_db()
        self.assertEqual(unambiguous.enrollment_id, self.enrollment.pk)
        self.add_second()
        ambiguous = Marks.objects.create(tenant=self.tenant, student=self.student, className="Starter", exam_type="final", marks_obtained=70, total_marks=100)
        migration.link_existing_marks(apps, editor)
        ambiguous.refresh_from_db()
        self.assertIsNone(ambiguous.enrollment_id)

    def test_complete_action_only_closes_selected_batch(self):
        second = self.add_second()
        response = self.client.post(f"/api/enrollments/{self.enrollment.pk}/complete/")
        self.assertEqual(response.status_code, 200, response.data)
        self.enrollment.refresh_from_db(); second.refresh_from_db()
        self.assertEqual(self.enrollment.status, "completed")
        self.assertEqual(second.status, "active")

    def test_student_profile_lists_every_active_batch(self):
        self.add_second()
        self.client.force_authenticate(self.student_user)
        response = self.client.get("/api/student/profile/")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual({row["batch"] for row in response.data["current_enrollments"]}, {self.first.pk, self.second.pk})
        self.assertIn("English", response.data["current_course"])
        self.assertIn("Science", response.data["current_course"])

    def test_course_wide_exam_retains_results_for_each_enrollment(self):
        other = create_enrollment(tenant=self.tenant, student=self.student, batch=self.target, enrollment_date=date(2026, 1, 1), created_by=self.admin)
        exam = Assessment.objects.create(tenant=self.tenant, course=self.english, teacher=self.assessment_teacher, title="Shared exam", assessment_type="quiz", maximum_marks=100, passing_marks=50, assessment_date=date(2026, 7, 1), status="published")
        for enrollment, marks in [(self.enrollment, 90), (other, 70)]:
            save_assessment_result(assessment=exam, enrollment=enrollment, marks_obtained=marks, user=self.admin)
        self.client.force_authenticate(self.student_user)
        response = self.client.get("/api/student/assessments/")
        self.assertEqual(response.status_code, 200, response.data)
        row = next(row for row in response.data["assessments"] if row["id"] == exam.pk)
        self.assertEqual({result["enrollment"] for result in row["results"]}, {self.enrollment.pk, other.pk})
        self.assertEqual({result["marks_obtained"] for result in row["results"]}, {90, 70})

    def test_repeated_completion_preserves_original_end_date(self):
        transition_enrollment(self.enrollment, status="completed", completed_date=date(2026, 7, 1))
        response = self.client.post(f"/api/enrollments/{self.enrollment.pk}/complete/")
        self.assertEqual(response.status_code, 200, response.data)
        self.enrollment.refresh_from_db()
        self.assertEqual(self.enrollment.completed_date, date(2026, 7, 1))
        self.assertEqual(self.enrollment.billing_profile.billing_end_date, date(2026, 7, 1))

    def test_joining_batch_assigns_its_existing_open_work(self):
        task = self.client.post("/api/assignments/", {"class_assigned": self.second.pk, "title": "Open work", "discription": "Work", "due_date": "2026-12-01", "total_marks": 100}, format="json")
        self.assertEqual(task.status_code, 201, task.data)
        self.assertFalse(Submission.objects.filter(assignment_id=task.data["id"]).exists())
        second = self.add_second()
        submission = Submission.objects.get(assignment_id=task.data["id"], student=self.student)
        self.assertEqual(submission.enrollment_id, second.pk)
        self.assertEqual(submission.status, "pending")
        self.client.force_authenticate(self.student_user)
        response = self.client.get("/api/student/assignments/")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertIn(task.data["id"], {row["id"] for row in response.data["assignments"]})

    def test_promotion_assigns_target_work_without_moving_old_submissions(self):
        for batch in [self.first, self.target]:
            response = self.client.post("/api/assignments/", {"class_assigned": batch.pk, "title": batch.name, "discription": "Work", "due_date": "2026-12-01", "total_marks": 100}, format="json")
            self.assertEqual(response.status_code, 201, response.data)
        old_submission = Submission.objects.get(enrollment=self.enrollment)
        new, _ = promote_student(self.student, self.target, user=self.admin, source_enrollment=self.enrollment, promotion_date=date(2026, 7, 1))
        old_submission.refresh_from_db()
        self.assertEqual(old_submission.enrollment_id, self.enrollment.pk)
        self.assertEqual(Submission.objects.get(enrollment=new).assignment.class_assigned_id, self.target.pk)
