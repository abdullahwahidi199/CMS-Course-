import json
from datetime import date
from types import SimpleNamespace

from django.test import SimpleTestCase, TestCase
from rest_framework.test import APIClient

from .models import Classes, Course, Role, Tenant, User
from .rbac import seed_permissions_and_roles
from .shamsi import CALENDAR_MODULES, get_module_calendar, normalize_calendar_settings


class BatchCalendarSettingsTests(SimpleTestCase):
    def tenant(self, settings):
        return SimpleNamespace(notification_settings={"calendar_settings": settings})

    def test_batches_replaces_classes_in_the_settings_catalog(self):
        self.assertIn("batches", CALENDAR_MODULES)
        self.assertNotIn("classes", CALENDAR_MODULES)

    def test_legacy_classes_selection_is_preserved(self):
        settings = {"default_calendar": "shamsi", "classes_calendar": "gregorian"}
        self.assertEqual(normalize_calendar_settings(settings)["batches_calendar"], "gregorian")
        self.assertEqual(get_module_calendar(self.tenant(settings), "batches"), "gregorian")
        self.assertEqual(get_module_calendar(self.tenant(settings), "classes"), "gregorian")

    def test_new_batches_selection_overrides_legacy_classes_selection(self):
        settings = {"default_calendar": "gregorian", "batches_calendar": "shamsi", "classes_calendar": "gregorian"}
        self.assertEqual(normalize_calendar_settings(settings)["classes_calendar"], "shamsi")
        self.assertEqual(get_module_calendar(self.tenant(settings), "batches"), "shamsi")

    def test_explicit_inherit_uses_the_global_default(self):
        settings = {"default_calendar": "shamsi", "batches_calendar": "inherit", "classes_calendar": "gregorian"}
        self.assertEqual(get_module_calendar(self.tenant(settings), "batches"), "shamsi")
        self.assertEqual(get_module_calendar(self.tenant(settings), "classes"), "shamsi")

    def test_invalid_and_serialized_settings_are_normalized(self):
        normalized = normalize_calendar_settings(json.dumps({"default_calendar": "gregorian", "batches_calendar": "invalid"}))
        self.assertEqual(normalized["batches_calendar"], "inherit")
        self.assertEqual(normalized["classes_calendar"], "inherit")


class BatchCalendarApiTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.tenant = Tenant.objects.create(name="Batch calendar center", notification_settings={"fee_due": True})
        seed_permissions_and_roles(cls.tenant)
        cls.admin = User.objects.create_user(username="batch-calendar-admin", tenant=cls.tenant, role=Role.objects.get(tenant=cls.tenant, slug="admin"))
        cls.course = Course.objects.create(tenant=cls.tenant, name="English")
        cls.batch = Classes.objects.create(tenant=cls.tenant, course=cls.course, name="Calendar batch", subjects="English", startDate=date(2026, 3, 21), endDate=date(2026, 7, 31))

    def setUp(self):
        self.client = APIClient()
        self.admin.tenant = self.tenant
        self.client.force_authenticate(self.admin)

    def set_calendar(self, default="gregorian", **choices):
        self.tenant.notification_settings = {
            **self.tenant.notification_settings,
            "calendar_settings": {"default_calendar": default, **choices},
        }
        self.tenant.save(update_fields=["notification_settings"])

    def test_lists_and_detail_use_batches_instead_of_the_global_default(self):
        for default, selection, expected in [("gregorian", "shamsi", "1405-01-01"), ("shamsi", "gregorian", "2026-03-21")]:
            self.set_calendar(default, batches_calendar=selection)
            for url in ["/api/classes/", "/api/classes/?summary=1", f"/api/classes/{self.batch.pk}/"]:
                with self.subTest(calendar=selection, url=url):
                    response = self.client.get(url)
                    self.assertEqual(response.status_code, 200, response.data)
                    row = response.data[0] if isinstance(response.data, list) else response.data
                    self.assertEqual(row["calendar_type"], selection)
                    self.assertEqual(row["startDate"], expected)

    def test_create_parses_shamsi_dates_and_returns_the_selected_calendar(self):
        self.set_calendar("gregorian", batches_calendar="shamsi")
        response = self.client.post("/api/classes/", {"name": "Shamsi batch", "course": self.course.pk, "subjects": "Math", "startDate": "1405-01-01", "endDate": "1405-02-10"}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        created = Classes.objects.get(pk=response.data["id"])
        self.assertEqual(created.startDate, date(2026, 3, 21))
        self.assertEqual(created.endDate, date(2026, 4, 30))
        self.assertEqual(response.data["calendar_type"], "shamsi")
        self.assertEqual(response.data["startDate"], "1405-01-01")

    def test_gregorian_picker_values_can_be_saved_when_shamsi_is_selected(self):
        self.set_calendar("gregorian", batches_calendar="shamsi")
        response = self.client.post("/api/classes/", {"name": "Picker batch", "course": self.course.pk, "subjects": "Math", "startDate": "2026-03-21", "endDate": "2026-07-31"}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(Classes.objects.get(pk=response.data["id"]).endDate, date(2026, 7, 31))
        self.assertEqual(response.data["calendar_type"], "shamsi")
        self.assertEqual(response.data["startDate"], "1405-01-01")

    def test_edit_and_lifecycle_responses_use_the_batches_setting(self):
        self.set_calendar("gregorian", batches_calendar="shamsi")
        response = self.client.patch(f"/api/classes/{self.batch.pk}/", {"startDate": "2026-04-05"}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.batch.refresh_from_db()
        self.assertEqual(self.batch.startDate, date(2026, 4, 5))
        self.assertEqual(response.data["startDate"], "1405-01-16")
        response = self.client.post(f"/api/classes/{self.batch.pk}/deactivate/")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["calendar_type"], "shamsi")
        self.assertEqual(response.data["startDate"], "1405-01-16")

    def test_legacy_classes_settings_still_control_batches(self):
        self.set_calendar("shamsi", classes_calendar="gregorian")
        response = self.client.get("/api/classes/?summary=1")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data[0]["calendar_type"], "gregorian")
        self.assertEqual(response.data[0]["startDate"], "2026-03-21")

    def test_calendar_choice_survives_save_and_reload(self):
        response = self.client.patch("/api/update-tenant/", {"calendar_settings": json.dumps({"default_calendar": "shamsi", "batches_calendar": "gregorian"})}, format="multipart")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["calendar_settings"]["batches_calendar"], "gregorian")
        self.tenant.refresh_from_db()
        self.assertTrue(self.tenant.notification_settings["fee_due"])
        self.assertEqual(self.tenant.notification_settings["calendar_settings"]["batches_calendar"], "gregorian")
        response = self.client.get("/api/get-tenant/")
        self.assertEqual(response.data["calendar_settings"]["batches_calendar"], "gregorian")
