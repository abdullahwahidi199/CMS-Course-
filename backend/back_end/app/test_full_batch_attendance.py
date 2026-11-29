from datetime import date

from django.test import TestCase
from rest_framework.test import APIClient

from .models import Attendance, Classes, Course, Enrollment, RBACPermission, Role, Students, Teachers, Tenant, User
from .rbac import seed_permissions_and_roles


class FullBatchAttendanceTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.tenant = Tenant.objects.create(name="Paper register center", notification_settings={
            "calendar_settings": {"default_calendar": "shamsi", "batches_calendar": "gregorian", "attendance_calendar": "shamsi"},
        })
        seed_permissions_and_roles(cls.tenant)
        cls.admin = User.objects.create_user(username="full-register-admin", tenant=cls.tenant, role=Role.objects.get(tenant=cls.tenant, slug="admin"))
        cls.course = Course.objects.create(tenant=cls.tenant, name="English", code="PAPER-ENG")
        cls.batch = Classes.objects.create(tenant=cls.tenant, course=cls.course, name="Paper batch", subjects="English", startDate=date(2026, 1, 1), endDate=date(2026, 2, 28))
        cls.students = []
        for number, name in enumerate(["Amin", "Bashir"]):
            user = User.objects.create_user(username=f"full-register-student-{number}", tenant=cls.tenant)
            student = Students.objects.create(tenant=cls.tenant, user=user, name=name, f_name="Guardian", parent_mobile_number="0700000000", address="Test")
            Enrollment.objects.create(tenant=cls.tenant, student=student, batch=cls.batch, course=cls.course, enrollment_date=date(2026, 1, 1))
            cls.students.append(student)
        Attendance.objects.create(tenant=cls.tenant, class_fk=cls.batch, student=cls.students[0], date=date(2026, 1, 5), status="present", is_present=True)
        Attendance.objects.create(tenant=cls.tenant, class_fk=cls.batch, student=cls.students[0], date=date(2026, 11, 2), status="present", is_present=True)
        Attendance.objects.create(tenant=cls.tenant, class_fk=cls.batch, student=cls.students[1], date=date(2026, 11, 3), status="absent")

    def setUp(self):
        self.client = APIClient()
        self.admin.tenant = self.tenant
        self.client.force_authenticate(self.admin)
        self.url = f"/api/classes/{self.batch.pk}/attendance-register/"

    def add_student(self, name, enrolled=date(2026, 1, 1), status="active", completed=None):
        user = User.objects.create_user(username="register-extra-" + name, tenant=self.tenant)
        student = Students.objects.create(tenant=self.tenant, user=user, name=name, f_name="Guardian", parent_mobile_number="0700000000", address="Test")
        if enrolled:
            Enrollment.objects.create(tenant=self.tenant, student=student, batch=self.batch, course=self.course, enrollment_date=enrolled, status=status, completed_date=completed)
        return student

    def mark(self, student, day, status="present", **extra):
        return Attendance.objects.create(tenant=self.tenant, class_fk=self.batch, student=student, date=day, status=status, is_present=status in ["present", "late"], **extra)

    def teacher(self, name):
        user = User.objects.create_user(username="register-teacher-" + name, tenant=self.tenant, role=Role.objects.get(tenant=self.tenant, slug="teacher"))
        return Teachers.objects.create(tenant=self.tenant, user=user, full_name=name, phone_number="0700000000", email_address=name + "@example.com", subject="English")

    def test_month_options_use_saved_attendance_and_default_to_latest_not_planned_end(self):
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual([month["key"] for month in response.data["months"]], ["2026-01", "2026-11"])
        self.assertEqual(response.data["month"]["key"], "2026-11")
        self.assertEqual(response.data["calendar_type"], "gregorian")
        self.assertEqual(len(response.data["dates"]), 30)
        self.assertEqual(response.data["dates"][0], {"date": "2026-11-01", "day": 1, "weekday": "Sun"})
        self.assertEqual(len(response.data["records"]), 2)

    def test_selecting_an_older_month_changes_records_and_keeps_all_month_options(self):
        response = self.client.get(self.url, {"month": "2026-01"})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(len(response.data["dates"]), 31)
        self.assertEqual([row["date"] for row in response.data["records"]], ["2026-01-05"])
        self.assertEqual([month["key"] for month in response.data["months"]], ["2026-01", "2026-11"])

    def test_records_before_start_and_after_end_in_other_years_are_available(self):
        self.mark(self.students[0], date(2025, 12, 31))
        self.mark(self.students[0], date(2027, 2, 7), "late")
        response = self.client.get(self.url)
        self.assertEqual([month["key"] for month in response.data["months"]], ["2025-12", "2026-01", "2026-11", "2027-02"])
        self.assertEqual(response.data["month"]["key"], "2027-02")
        self.assertEqual(len(response.data["dates"]), 28)
        self.assertEqual(response.data["records"][0]["status"], "late")

    def test_unmarked_and_other_batch_records_do_not_add_month_options(self):
        self.mark(self.students[0], date(2026, 12, 1), "absent", is_marked=False)
        other = Classes.objects.create(tenant=self.tenant, name="Other", subjects="Math", startDate=date(2026, 1, 1), endDate=date(2026, 12, 31))
        Attendance.objects.create(tenant=self.tenant, class_fk=other, student=self.students[0], date=date(2027, 1, 1))
        response = self.client.get(self.url)
        self.assertEqual([month["key"] for month in response.data["months"]], ["2026-01", "2026-11"])

    def test_former_archived_students_keep_their_historical_records(self):
        self.students[1].archive()
        self.students[1].user.is_active = False
        self.students[1].user.save(update_fields=["is_active"])
        Enrollment.objects.filter(student=self.students[1], batch=self.batch).update(status="transferred", completed_date=date(2026, 5, 1))
        response = self.client.get(self.url)
        self.assertIn(self.students[1].pk, [row["id"] for row in response.data["students"]])
        self.assertIn(self.students[1].pk, [row["student"] for row in response.data["records"]])

    def test_unmarked_enrolled_students_are_included_without_inventing_absences(self):
        student = self.add_student("Dawood")
        response = self.client.get(self.url)
        self.assertIn(student.pk, [row["id"] for row in response.data["students"]])
        self.assertNotIn(student.pk, [row["student"] for row in response.data["records"]])

    def test_future_and_completed_enrollments_are_not_added_to_unrelated_months(self):
        future = self.add_student("Future", enrolled=date(2027, 1, 1))
        past = self.add_student("Past", status="completed", completed=date(2026, 5, 1))
        response = self.client.get(self.url)
        ids = [row["id"] for row in response.data["students"]]
        self.assertNotIn(future.pk, ids)
        self.assertNotIn(past.pk, ids)
        january = self.client.get(self.url, {"month": "2026-01"})
        self.assertIn(past.pk, [row["id"] for row in january.data["students"]])

    def test_legacy_students_with_attendance_and_no_enrollment_stay_visible(self):
        student = self.add_student("Legacy", enrolled=None)
        self.mark(student, date(2026, 11, 7))
        response = self.client.get(self.url)
        self.assertIn(student.pk, [row["id"] for row in response.data["students"]])

    def test_multiple_enrollments_do_not_duplicate_student_rows(self):
        Enrollment.objects.create(tenant=self.tenant, student=self.students[0], batch=self.batch, course=self.course, enrollment_date=date(2026, 10, 1), status=Enrollment.Status.COMPLETED, completed_date=date(2026, 10, 31))
        response = self.client.get(self.url)
        self.assertEqual(len(response.data["students"]), 2)

    def test_full_register_is_not_truncated_to_the_default_page_size(self):
        for index in range(28):
            self.add_student(f"Extra-{index}")
        response = self.client.get(self.url)
        self.assertEqual(len(response.data["students"]), 30)

    def test_months_without_recorded_attendance_are_rejected(self):
        for month in ["2026-02", "not-a-month", "9999-99"]:
            with self.subTest(month=month):
                response = self.client.get(self.url, {"month": month})
                self.assertEqual(response.status_code, 400, response.data)

    def test_empty_batch_has_no_recorded_months(self):
        batch = Classes.objects.create(tenant=self.tenant, name="Empty", subjects="Math", startDate=date(2026, 1, 1), endDate=date(2027, 12, 31))
        response = self.client.get(f"/api/classes/{batch.pk}/attendance-register/")
        self.assertEqual(response.status_code, 200, response.data)
        for key in ["months", "dates", "students", "records"]:
            self.assertEqual(response.data[key], [])
        self.assertIsNone(response.data["month"])

    def test_shamsi_months_follow_batches_setting_and_split_gregorian_months(self):
        self.tenant.notification_settings = {"calendar_settings": {"default_calendar": "gregorian", "batches_calendar": "shamsi", "attendance_calendar": "gregorian"}}
        self.tenant.save(update_fields=["notification_settings"])
        self.mark(self.students[0], date(2026, 3, 20))
        self.mark(self.students[0], date(2026, 3, 21))
        hut = self.client.get(self.url, {"month": "1404-12"})
        self.assertEqual(hut.status_code, 200, hut.data)
        self.assertEqual(hut.data["month"]["label"], "Hut 1404")
        self.assertEqual(len(hut.data["dates"]), 29)
        self.assertEqual(hut.data["records"][0]["date"], "2026-03-20")
        hamal = self.client.get(self.url, {"month": "1405-01"})
        self.assertEqual(len(hamal.data["dates"]), 31)
        self.assertEqual(hamal.data["dates"][0]["date"], "2026-03-21")
        self.assertEqual(hamal.data["records"][0]["date"], "2026-03-21")

    def test_shamsi_leap_day_is_not_lost(self):
        self.tenant.notification_settings = {"calendar_settings": {"batches_calendar": "shamsi"}}
        self.tenant.save(update_fields=["notification_settings"])
        self.mark(self.students[0], date(2025, 3, 20))
        response = self.client.get(self.url, {"month": "1403-12"})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(len(response.data["dates"]), 30)
        self.assertEqual(response.data["dates"][-1]["date"], "2025-03-20")

    def test_only_assigned_teachers_can_read_the_register(self):
        first = self.teacher("First")
        second = self.teacher("Second")
        self.batch.teachers.add(first, second)
        for teacher in [first, second]:
            self.client.force_authenticate(teacher.user)
            response = self.client.get(self.url)
            self.assertEqual(response.status_code, 200, response.data)
        other = self.teacher("Other")
        self.client.force_authenticate(other.user)
        self.assertEqual(self.client.get(self.url).status_code, 404)

    def test_another_center_cannot_read_the_batch(self):
        foreign = Tenant.objects.create(name="Foreign")
        batch = Classes.objects.create(tenant=foreign, name="Foreign batch", subjects="Math", startDate=date(2026, 1, 1), endDate=date(2026, 12, 31))
        self.assertEqual(self.client.get(f"/api/classes/{batch.pk}/attendance-register/").status_code, 404)

    def test_attendance_view_permission_is_required(self):
        role = Role.objects.create(tenant=self.tenant, name="No attendance", slug="no-attendance")
        user = User.objects.create_user(username="no-register-permission", tenant=self.tenant, role=role)
        self.client.force_authenticate(user)
        self.assertEqual(self.client.get(self.url).status_code, 403)

    def test_student_accounts_cannot_read_classmates_attendance(self):
        role = Role.objects.get(tenant=self.tenant, slug="student")
        role.permissions.add(RBACPermission.objects.get(code="attendance.view"))
        user = self.students[0].user
        user.role = role
        user.save(update_fields=["role"])
        self.client.force_authenticate(user)
        self.assertEqual(self.client.get(self.url).status_code, 403)

    def test_register_requires_login_and_does_not_accept_writes(self):
        self.assertEqual(self.client.post(self.url, {}, format="json").status_code, 405)
        self.client.force_authenticate(None)
        self.assertIn(self.client.get(self.url).status_code, [401, 403])

    def test_legacy_jawza_attendance_remains_available_with_new_qaws_records(self):
        self.tenant.notification_settings = {"calendar_settings": {"batches_calendar": "shamsi"}}
        self.tenant.save(update_fields=["notification_settings"])
        Enrollment.objects.filter(batch=self.batch, student=self.students[0]).update(enrollment_date=date(2026, 7, 6))
        legacy = Attendance.objects.create(
            tenant=None, class_fk=self.batch, student=self.students[0],
            date=date(2026, 6, 8), status="absent", is_present=False,
        )
        self.mark(self.students[0], date(2026, 11, 25))
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200, response.data)
        keys = [month["key"] for month in response.data["months"]]
        self.assertIn("1405-03", keys)
        self.assertIn("1405-09", keys)
        jawza = self.client.get(self.url, {"month": "1405-03"})
        self.assertEqual(jawza.status_code, 200, jawza.data)
        self.assertEqual(jawza.data["month"]["label"], "Jawza 1405")
        self.assertIn(self.students[0].pk, [student["id"] for student in jawza.data["students"]])
        self.assertEqual(jawza.data["records"][0]["id"], legacy.pk)
        self.assertEqual(jawza.data["records"][0]["status"], "absent")
        legacy.refresh_from_db()
        self.assertIsNone(legacy.tenant_id)

    def test_legacy_support_never_includes_foreign_students_or_explicit_foreign_records(self):
        foreign = Tenant.objects.create(name="Legacy foreign center")
        user = User.objects.create_user(username="legacy-foreign-student", tenant=foreign)
        student = Students.objects.create(tenant=foreign, user=user, name="Foreign", f_name="Guardian", parent_mobile_number="0700000000", address="Test")
        Attendance.objects.create(tenant=None, class_fk=self.batch, student=student, date=date(2026, 6, 8), status="present")
        Attendance.objects.create(tenant=foreign, class_fk=self.batch, student=self.students[0], date=date(2026, 7, 8), status="present")
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual([month["key"] for month in response.data["months"]], ["2026-01", "2026-11"])
        self.assertNotIn(student.pk, [row["id"] for row in response.data["students"]])

    def test_only_supported_statuses_can_be_newly_marked(self):
        from .serializers import AttendanceMarkSerializer
        for status in ["present", "absent", "late", "holiday"]:
            with self.subTest(status=status):
                serializer = AttendanceMarkSerializer(data={"records": [{"id": 1, "status": status}]})
                self.assertTrue(serializer.is_valid(), serializer.errors)
        for status in ["excused", "sick_leave", "unknown"]:
            with self.subTest(status=status):
                serializer = AttendanceMarkSerializer(data={"records": [{"id": 1, "status": status}]})
                self.assertFalse(serializer.is_valid())
