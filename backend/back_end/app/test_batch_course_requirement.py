from datetime import date
from decimal import Decimal

from django.test import TestCase
from rest_framework.test import APIClient

from .models import Classes, Course, Enrollment, EnrollmentBillingProfile, FeePlan, Invoice, Role, Tenant, User
from .rbac import seed_permissions_and_roles


class BatchCourseRequirementTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.tenant = Tenant.objects.create(
            name="Batch course school",
            notification_settings={"calendar_settings": {"default_calendar": "gregorian"}},
        )
        seed_permissions_and_roles(cls.tenant)
        cls.admin = User.objects.create(
            username="batch-course-admin", tenant=cls.tenant,
            role=Role.objects.get(tenant=cls.tenant, slug="admin"),
        )
        cls.course = Course.objects.create(tenant=cls.tenant, name="English", code="ENG")
        cls.batch = Classes.objects.create(
            tenant=cls.tenant, course=cls.course, name="Existing batch", subjects="English",
            startDate=date(2026, 1, 1), endDate=date(2026, 12, 31),
        )

    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(self.admin)

    def batch_payload(self, **overrides):
        return {
            "name": "New batch", "course": self.course.pk, "subjects": "English",
            "startDate": "2026-01-01", "endDate": "2026-12-31", **overrides,
        }

    def test_create_requires_a_nonempty_course_without_saving_a_batch(self):
        missing = self.batch_payload()
        missing.pop("course")
        for payload in (missing, self.batch_payload(course=None), self.batch_payload(course="")):
            with self.subTest(payload=payload):
                response = self.client.post("/api/classes/", payload, format="json")
                self.assertEqual(response.status_code, 400, response.data)
                self.assertIn("course", response.data)
                self.assertIn("Select a course", str(response.data["course"]))
                self.assertEqual(Classes.objects.filter(tenant=self.tenant).count(), 1)

    def test_a_batch_with_a_course_can_complete_admission_and_create_billing(self):
        FeePlan.objects.create(tenant=self.tenant, course=self.course, monthly_fee=250, currency="AFN")
        response = self.client.post("/api/classes/", self.batch_payload(), format="json")
        self.assertEqual(response.status_code, 201, response.data)
        batch = Classes.objects.get(pk=response.data["id"])
        self.assertEqual(batch.course_id, self.course.pk)
        admission = self.client.post("/api/admissions/", {
            "student": {"first_name": "New", "last_name": "Student"},
            "account": {"create_user": False},
            "academic": {"batches": [batch.pk], "enrollment_date": "2026-01-01"},
        }, format="json")
        self.assertEqual(admission.status_code, 201, admission.data)
        enrollment = Enrollment.objects.get(student_id=admission.data["student"]["id"], batch=batch)
        self.assertEqual(enrollment.course_id, self.course.pk)
        self.assertTrue(EnrollmentBillingProfile.objects.filter(enrollment=enrollment).exists())
        self.assertEqual(Invoice.objects.get(enrollment=enrollment).monthly_fee, Decimal("250.00"))

    def test_an_existing_batch_cannot_have_its_course_cleared(self):
        response = self.client.patch(f"/api/classes/{self.batch.pk}/", {"course": None}, format="json")
        self.assertEqual(response.status_code, 400, response.data)
        self.assertIn("course", response.data)
        self.batch.refresh_from_db()
        self.assertEqual(self.batch.course_id, self.course.pk)

    def test_unrelated_partial_edits_keep_the_existing_course(self):
        response = self.client.patch(f"/api/classes/{self.batch.pk}/", {"name": "Renamed batch"}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.batch.refresh_from_db()
        self.assertEqual(self.batch.name, "Renamed batch")
        self.assertEqual(self.batch.course_id, self.course.pk)

    def test_a_course_from_another_institution_cannot_be_selected(self):
        foreign = Tenant.objects.create(name="Other school")
        course = Course.objects.create(tenant=foreign, name="Foreign course")
        response = self.client.post("/api/classes/", self.batch_payload(course=course.pk), format="json")
        self.assertEqual(response.status_code, 400, response.data)
        self.assertIn("course", response.data)
        self.assertEqual(Classes.objects.filter(tenant=self.tenant).count(), 1)
