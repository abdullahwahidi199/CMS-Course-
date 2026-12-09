from datetime import date
from unittest.mock import patch

from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext

from .models import Classes, Course, Enrollment, Invoice, RoomOfClass, Students, Teachers, Tenant, User, Role
from .querysets import batch_queryset, course_queryset, student_detail_queryset, teacher_queryset
from .serializers import ClassesSerializer, CourseSerializer, StudentsSerializer, TeachersSerializer
from .services.user_service import get_required_role


class QueryPerformanceTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.tenant = Tenant.objects.create(name="Performance School")
        cls.role = Role.objects.create(tenant=cls.tenant, name="Teacher", slug="teacher")
        cls.course = Course.objects.create(tenant=cls.tenant, name="Math", code="M")
        cls.room = RoomOfClass.objects.create(tenant=cls.tenant, name="Room A")
        cls.student = Students.objects.create(tenant=cls.tenant, user=User.objects.create_user(username="perf-student", tenant=cls.tenant), name="Student")
        for index in range(5):
            teacher = Teachers.objects.create(tenant=cls.tenant, user=User.objects.create_user(username=f"perf-{index}", tenant=cls.tenant), full_name=f"Teacher {index}")
            batch = Classes.objects.create(tenant=cls.tenant, course=cls.course, roomOfClass=cls.room, name=f"Batch {index}", startDate=date(2026, 1, 1), endDate=date(2026, 12, 31))
            batch.teachers.add(teacher)
            Enrollment.objects.create(tenant=cls.tenant, student=cls.student, course=cls.course, batch=batch)

    def assert_bounded(self, queryset, serializer):
        first_pk = queryset.values_list("pk", flat=True).first()
        with CaptureQueriesContext(connection) as small:
            serializer(queryset.filter(pk=first_pk), many=True).data
        with CaptureQueriesContext(connection) as large:
            rows = serializer(queryset.all(), many=True).data
        self.assertTrue(rows)
        # Increasing rows must not add queries.
        self.assertLessEqual(len(large), len(small))

    def test_teacher_list_queries_do_not_grow_per_teacher(self):
        self.assert_bounded(teacher_queryset().filter(tenant=self.tenant), TeachersSerializer)

    def test_batch_list_queries_do_not_grow_per_batch(self):
        self.assert_bounded(batch_queryset(Classes.objects.filter(tenant=self.tenant)), ClassesSerializer)

    def test_course_summary_matches_original_calculations(self):
        course = course_queryset(Course.objects.filter(pk=self.course.pk)).get()
        with self.assertNumQueries(0):
            data = CourseSerializer(course).data
        self.assertEqual(data["batch_count"], 5)
        self.assertEqual(data["active_student_count"], 5)
        self.assertEqual(data["total_revenue"], 0)
        self.assertEqual(data["batches"][0]["roomOfClass_details"]["name"], "Room A")
        self.student.user.is_active = False
        self.student.user.save(update_fields=["is_active"])
        course = course_queryset(Course.objects.filter(pk=self.course.pk)).get()
        self.assertEqual(CourseSerializer(course).data["active_student_count"], 0)

    def test_existing_role_does_not_seed_permissions(self):
        with patch("app.rbac.seed_missing_permissions") as seed:
            self.assertEqual(get_required_role(tenant=self.tenant, slug="teacher"), self.role)
        seed.assert_not_called()

    def test_archived_role_is_not_recreated(self):
        from rest_framework.exceptions import ValidationError
        self.role.is_archived = True
        self.role.save(update_fields=["is_archived"])
        with patch("app.rbac.seed_missing_permissions") as seed:
            with self.assertRaises(ValidationError):
                get_required_role(tenant=self.tenant, slug="teacher")
        seed.assert_not_called()

    def test_student_history_serializes_without_extra_queries(self):
        students = list(student_detail_queryset(Students.objects.filter(pk=self.student.pk)))
        with self.assertNumQueries(0):
            data = StudentsSerializer(students, many=True).data
        self.assertEqual(len(data[0]["current_enrollments"]), 5)
        self.assertEqual(data[0]["previous_enrollments"], [])

    def test_invoice_totals_exclude_cancelled_and_survive_enrollment_filters(self):
        from rest_framework.test import APIRequestFactory, force_authenticate
        from .views import studentsApi
        batch = self.course.batches.first()
        for number, status in enumerate([Invoice.Status.PENDING, Invoice.Status.CANCELLED]):
            Invoice.objects.create(
                tenant=self.tenant, invoice_number=f"PERF-{number}", student=self.student,
                course=self.course, batch=batch, month=number + 1, year=2026,
                due_date=date(2026, 12, 31), amount=10, final_amount=10,
                paid_amount=7, balance=3, status=status,
            )
        factory = APIRequestFactory()
        for params in ({}, {"batch": batch.pk}, {"payment_status": "partial"}, {"min_outstanding": "2"}):
            request = factory.get("/api/students/", params)
            force_authenticate(request, user=self.student.user)
            with patch("app.views.method_permission", return_value=None):
                response = studentsApi(request)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(len(response.data), 1)
            row = response.data[0]
            self.assertEqual(row["billing_total"], 10)
            self.assertEqual(row["billing_paid"], 7)
            self.assertEqual(row["billing_outstanding"], 3)
            self.assertEqual(row["billing_invoice_count"], 1)
        course = course_queryset(Course.objects.filter(pk=self.course.pk)).get()
        self.assertEqual(CourseSerializer(course).data["total_revenue"], 7)
        batch = batch_queryset(Classes.objects.filter(pk=batch.pk)).get()
        self.assertEqual(ClassesSerializer(batch).data["total_earnings"], 7)

    def test_student_update_invalidates_enrollment_groups(self):
        student = student_detail_queryset(Students.objects.filter(pk=self.student.pk)).get()
        serializer = StudentsSerializer(student, data={"is_active": False}, partial=True)
        self.assertTrue(serializer.is_valid(), serializer.errors)
        serializer.save()
        self.assertEqual(serializer.data["current_enrollments"], [])
        self.assertEqual(len(serializer.data["previous_enrollments"]), 5)
