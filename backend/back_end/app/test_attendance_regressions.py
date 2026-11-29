from datetime import date, time
from django.test import TestCase
from rest_framework.test import APIClient
from .models import Attendance, AttendanceSession, Classes, Course, Enrollment, RBACPermission, Role, Students, Teachers, Tenant, User


class AttendanceRegisterTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.tenant = Tenant.objects.create(name="Attendance school", notification_settings={"calendar_settings": {"default_calendar": "gregorian", "module_calendars": {"attendance": "gregorian"}}})
        cls.role = Role.objects.create(tenant=cls.tenant, name="Admin", slug="admin")
        cls.admin = User.objects.create(username="attendance-admin", tenant=cls.tenant, role=cls.role)
        for action in ["view", "create", "mark", "approve", "manage", "update", "delete"]:
            permission, _ = RBACPermission.objects.get_or_create(code=f"attendance.{action}", defaults={"module": "attendance", "action": action, "label": action})
            cls.role.permissions.add(permission)
        cls.course = Course.objects.create(tenant=cls.tenant, name="English", code="ATT-ENG")
        cls.batch = Classes.objects.create(tenant=cls.tenant, course=cls.course, name="Starter", subjects="English", startDate=date(2026, 1, 1), endDate=date(2026, 12, 31))
        cls.students = []
        for index in range(2):
            user = User.objects.create(username=f"attendance-student-{index}", tenant=cls.tenant)
            student = Students.objects.create(tenant=cls.tenant, user=user, name=f"Student {index}", f_name="Father", parent_mobile_number="555", address="Test")
            Enrollment.objects.create(tenant=cls.tenant, student=student, course=cls.course, batch=cls.batch, enrollment_date=date(2026, 1, 1))
            cls.students.append(student)

    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(self.admin)

    def open(self):
        response = self.client.post("/api/attendance-sessions/open/", {"batch": self.batch.pk, "date": "2026-11-25"}, format="json")
        self.assertIn(response.status_code, [200, 201], response.data)
        return response.data

    def mark(self, session, rows=None):
        return self.client.post(f"/api/attendance-sessions/{session['id']}/mark/", {"records": rows if rows is not None else [{"id": row["id"], "status": "present"} for row in session["records"]]}, format="json")

    def test_open_creates_unmarked_roster_without_absences(self):
        data = self.open()
        self.assertEqual(len(data["records"]), 2)
        self.assertTrue(all(row["is_marked"] is False for row in data["records"]))
        self.assertEqual(data["absent_count"], 0)
        report = self.client.get("/api/attendance-records/report/")
        self.assertEqual(report.status_code, 200, report.data)
        self.assertEqual(report.data["total"], 0)

    def test_reopening_keeps_marks_remarks_and_session_state(self):
        data = self.open()
        record = Attendance.objects.get(pk=data["records"][0]["id"])
        record.remarks = "Arrived by bus"
        record.check_in_time = time(8, 15)
        record.save()
        result = self.mark(data)
        self.assertEqual(result.status_code, 200, result.data)
        again = self.open()
        self.assertEqual(again["status"], "submitted")
        self.assertEqual(again["present_count"], 2)
        self.assertEqual(again["records"][0]["remarks"], "Arrived by bus")
        self.assertEqual(again["records"][0]["check_in_time"], "08:15:00")
        self.assertEqual(AttendanceSession.objects.count(), 1)
        self.assertEqual(Attendance.objects.count(), 2)

    def test_bad_status_and_foreign_record_reject_entire_save(self):
        data = self.open()
        for invalid in [{"id": data["records"][1]["id"], "status": "unknown"}, {"id": 99999, "status": "late"}]:
            result = self.mark(data, [{"id": data["records"][0]["id"], "status": "present"}, invalid])
            self.assertEqual(result.status_code, 400, result.data)
            self.assertFalse(Attendance.objects.filter(is_marked=True).exists())

    def test_duplicate_ids_and_empty_saves_rejected(self):
        data = self.open()
        for rows in [[], [{"id": data["records"][0]["id"], "status": "present"}] * 2]:
            result = self.mark(data, rows)
            self.assertEqual(result.status_code, 400)
            self.assertFalse(Attendance.objects.filter(is_marked=True).exists())

    def test_partial_save_remains_open_and_cannot_be_approved_or_locked(self):
        data = self.open()
        result = self.mark(data, [{"id": data["records"][0]["id"], "status": "late"}])
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.data["status"], "open")
        for action in ["approve", "lock"]:
            response = self.client.post(f"/api/attendance-sessions/{data['id']}/{action}/")
            self.assertEqual(response.status_code, 400, response.data)

    def test_locked_session_cannot_be_reset_edited_approved_or_deleted(self):
        data = self.open()
        self.mark(data)
        locked = self.client.post(f"/api/attendance-sessions/{data['id']}/lock/")
        self.assertEqual(locked.status_code, 200, locked.data)
        self.assertEqual(self.open()["status"], "locked")
        self.assertEqual(self.mark(data).status_code, 400)
        self.assertEqual(self.client.post(f"/api/attendance-sessions/{data['id']}/approve/").status_code, 400)
        self.assertEqual(self.client.delete(f"/api/attendance-sessions/{data['id']}/").status_code, 400)
        self.assertTrue(all(row.status == "present" and row.is_locked for row in Attendance.objects.all()))

    def test_changing_approved_marks_requires_approval_again(self):
        data = self.open()
        self.mark(data)
        response = self.client.post(f"/api/attendance-sessions/{data['id']}/approve/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.open()["status"], "approved")
        changed = self.mark(data, [{"id": data["records"][0]["id"], "status": "absent"}])
        self.assertEqual(changed.data["status"], "submitted")
        self.assertIsNone(changed.data["approved_by"])
        self.assertFalse(Attendance.objects.exclude(approved_by=None).exists())

    def test_history_counts_and_detail_include_correct_roster(self):
        data = self.open()
        self.mark(data, [{"id": data["records"][0]["id"], "status": "late"}])
        result = self.client.get("/api/attendance-sessions/")
        self.assertEqual(result.status_code, 200, result.data)
        row = result.data["results"][0]
        self.assertEqual((row["late_count"], row["absent_count"], row["unmarked_count"], row["total_count"]), (1, 0, 1, 2))
        self.assertNotIn("records", row)
        detail = self.client.get(f"/api/attendance-sessions/{data['id']}/")
        self.assertEqual(len(detail.data["records"]), 2)

    def test_teacher_options_and_history_are_limited_to_assigned_classes(self):
        role = Role.objects.create(tenant=self.tenant, name="Teacher", slug="teacher")
        role.permissions.set(self.role.permissions.all())
        user = User.objects.create(username="attendance-teacher", tenant=self.tenant, role=role)
        teacher = Teachers.objects.create(tenant=self.tenant, user=user, full_name="Teacher", phone_number="555", email_address="teacher@example.test", subject="English")
        self.open()
        self.client.force_authenticate(user)
        result = self.client.get("/api/attendance-sessions/workspace-options/")
        self.assertEqual(result.status_code, 200, result.data)
        self.assertEqual(result.data["batches"], [])
        self.assertEqual(self.client.get("/api/attendance-sessions/").data["count"], 0)
        self.batch.teachers.add(teacher)
        self.assertEqual(len(self.client.get("/api/attendance-sessions/workspace-options/").data["batches"]), 1)
        self.assertEqual(self.client.get("/api/attendance-sessions/").data["count"], 1)

    def test_invalid_date_is_a_validation_error(self):
        response = self.client.post("/api/attendance-sessions/open/", {"batch": self.batch.pk, "date": "not-a-date"}, format="json")
        self.assertEqual(response.status_code, 400, response.data)
        self.assertFalse(AttendanceSession.objects.exists())

    def test_calendar_round_trip_resumes_same_session(self):
        from .shamsi import to_shamsi
        self.tenant.notification_settings = {"calendar_settings": {"default_calendar": "shamsi"}}
        self.tenant.save(update_fields=["notification_settings"])
        data = self.open()
        year, month, day = to_shamsi(date(2026, 11, 25))
        resumed = self.client.post("/api/attendance-sessions/open/", {"batch": self.batch.pk, "date": f"{year:04d}-{month:02d}-{day:02d}"}, format="json")
        self.assertEqual(resumed.status_code, 200, resumed.data)
        self.assertEqual(resumed.data["id"], data["id"])
        self.assertEqual(AttendanceSession.objects.count(), 1)

    def test_legacy_and_record_endpoints_cannot_change_locked_register(self):
        data = self.open()
        self.mark(data)
        self.client.post(f"/api/attendance-sessions/{data['id']}/lock/")
        legacy = self.client.post(f"/api/attendance/mark/{self.batch.pk}/", {"date": "2026-11-25", "attendance": [{"student_id": self.students[0].pk, "status": "absent"}]}, format="json")
        self.assertEqual(legacy.status_code, 400, legacy.data)
        record = self.client.patch(f"/api/attendance-records/{data['records'][0]['id']}/", {"status": "absent", "is_locked": False}, format="json")
        self.assertEqual(record.status_code, 400, record.data)
        self.assertTrue(all(row.status == "present" for row in Attendance.objects.all()))

    def test_student_serialization_omits_unmarked_roster(self):
        from .serializers import StudentsSerializer
        self.open()
        self.assertEqual(StudentsSerializer(self.students[0]).data["attendances"], [])
