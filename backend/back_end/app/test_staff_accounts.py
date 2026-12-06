from unittest.mock import patch

from django.db import IntegrityError
from django.test import TestCase
from rest_framework.test import APIClient

from .models import RBACPermission, Role, Staff, Tenant, User
from .rbac import seed_permissions_and_roles
from .services import staff_service
from .services.payroll_service import create_profile


class StaffAccountTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.tenant = Tenant.objects.create(name="Staff account center")
        seed_permissions_and_roles(cls.tenant)
        cls.admin = User.objects.create_user(username="staff-admin", password="Admin-8642!",
            tenant=cls.tenant, role=Role.objects.get(tenant=cls.tenant, slug="admin"))
        cls.access_role = Role.objects.create(tenant=cls.tenant, name="Office team", slug="office-team")
        cls.access_role.permissions.add(RBACPermission.objects.get(code="dashboard.view"))
        cls.other_tenant = Tenant.objects.create(name="Other staff center")
        seed_permissions_and_roles(cls.other_tenant)

    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(self.admin)

    def payload(self, **changes):
        return {"name": "Sara Ahmadi", "role": "Receptionist", "phone_number": "0700123456",
                "email": "sara@example.test", "username": "sara-office", "password": "Staff-8642!",
                "account_role": self.access_role.pk, "account_is_active": True, **changes}

    def create_staff(self, **changes):
        response = self.client.post("/api/staff/", self.payload(**changes), format="multipart")
        self.assertEqual(response.status_code, 201, response.data)
        return Staff.objects.select_related("user").get(pk=response.data["id"]), response

    def test_one_submission_creates_staff_and_hashed_login(self):
        staff, response = self.create_staff()
        self.assertEqual(staff.tenant_id, self.tenant.pk)
        self.assertEqual(staff.user.tenant_id, self.tenant.pk)
        self.assertTrue(staff.user.check_password("Staff-8642!"))
        self.assertNotEqual(staff.user.password, "Staff-8642!")
        self.assertEqual(staff.user.role_id, self.access_role.pk)
        self.assertEqual((staff.user.first_name, staff.user.last_name), ("Sara", "Ahmadi"))
        self.assertEqual(staff.user.phone, staff.phone_number)
        self.assertEqual(response.data["username"], "sara-office")
        self.assertNotIn("password", response.data)
        login = self.client.post("/api/token/", {"username": "sara-office", "password": "Staff-8642!"}, format="json")
        self.assertEqual(login.status_code, 200, login.data)
        self.assertIn("access", login.data)

    def test_staff_account_is_in_current_user_profile(self):
        staff, _ = self.create_staff()
        self.client.force_authenticate(staff.user)
        response = self.client.get("/api/auth/me/")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["staff_profile"]["id"], staff.pk)
        self.assertEqual(response.data["profile"]["name"], staff.name)
        self.assertNotIn("password", response.data["staff_profile"])

    def test_existing_staff_profiles_remain_usable_without_login(self):
        response = self.client.post("/api/staff/", {"name": "Support colleague", "role": "Support",
            "phone_number": "0700123457"}, format="multipart")
        self.assertEqual(response.status_code, 201, response.data)
        self.assertIsNone(Staff.objects.get(pk=response.data["id"]).user_id)
        self.assertIsNone(response.data["user"])

    def test_add_login_to_existing_staff_without_duplicating_profile(self):
        staff = Staff.objects.create(tenant=self.tenant, name="Existing staff", role="Office", phone_number="0700")
        response = self.client.put(f"/api/staff/{staff.pk}/", self.payload(), format="multipart")
        self.assertEqual(response.status_code, 200, response.data)
        staff.refresh_from_db()
        self.assertEqual(Staff.objects.filter(tenant=self.tenant).count(), 1)
        self.assertTrue(staff.user.check_password("Staff-8642!"))

    def test_edit_updates_contact_and_username_but_keeps_blank_password(self):
        staff, _ = self.create_staff()
        hashed = staff.user.password
        response = self.client.put(f"/api/staff/{staff.pk}/", {"name": "Sara Rahimi",
            "email": "sara.rahimi@example.test", "phone_number": "0799123456",
            "username": "sara-rahimi", "password": ""}, format="multipart")
        self.assertEqual(response.status_code, 200, response.data)
        staff.refresh_from_db()
        user = staff.user
        self.assertEqual(user.password, hashed)
        self.assertEqual((user.username, user.email, user.phone, user.last_name),
            ("sara-rahimi", "sara.rahimi@example.test", "0799123456", "Rahimi"))

    def test_password_and_access_role_can_be_changed_in_staff_form(self):
        staff, _ = self.create_staff()
        new_role = Role.objects.create(tenant=self.tenant, name="Finance", slug="finance")
        response = self.client.put(f"/api/staff/{staff.pk}/", {"password": "Updated-8642!",
            "account_role": new_role.pk}, format="multipart")
        self.assertEqual(response.status_code, 200, response.data)
        staff.user.refresh_from_db()
        self.assertTrue(staff.user.check_password("Updated-8642!"))
        self.assertEqual(staff.user.role_id, new_role.pk)

    def test_invalid_credentials_do_not_create_a_partial_profile_or_user(self):
        before = (Staff.objects.count(), User.objects.count())
        for changes in ({"password": "123"}, {"username": "staff-admin"},
                        {"username": "STAFF-ADMIN"}, {"username": "not a username"},
                        {"password": ""}, {"account_role": ""}):
            with self.subTest(changes=changes):
                response = self.client.post("/api/staff/", self.payload(**changes), format="multipart")
                self.assertEqual(response.status_code, 400, response.data)
                self.assertEqual((Staff.objects.count(), User.objects.count()), before)

    def test_failed_profile_save_rolls_back_the_created_login(self):
        before = User.objects.count()
        with patch.object(staff_service.Staff, "save", side_effect=IntegrityError("Simulated staff failure")):
            with self.assertRaises(IntegrityError):
                self.client.post("/api/staff/", self.payload(), format="multipart")
        self.assertEqual(User.objects.count(), before)
        self.assertFalse(Staff.objects.filter(name="Sara Ahmadi").exists())

    def test_duplicate_email_rolls_back_staff_and_account_edits(self):
        staff, _ = self.create_staff()
        User.objects.create_user(username="another-office", email="taken@example.test", tenant=self.tenant)
        response = self.client.put(f"/api/staff/{staff.pk}/", {"name": "Changed name",
            "email": "taken@example.test"}, format="multipart")
        self.assertEqual(response.status_code, 400, response.data)
        staff.refresh_from_db()
        self.assertEqual(staff.name, "Sara Ahmadi")
        self.assertEqual(staff.user.email, "sara@example.test")

    def test_role_must_be_active_local_and_suitable_for_staff(self):
        inactive = Role.objects.create(tenant=self.tenant, name="Inactive", slug="inactive", is_active=False)
        archived = Role.objects.create(tenant=self.tenant, name="Archived", slug="archived", is_archived=True)
        invalid = [inactive, archived, *Role.objects.filter(tenant=self.tenant, slug__in=["teacher", "student", "super-admin"]),
                   Role.objects.get(tenant=self.other_tenant, slug="admin")]
        for role in invalid:
            with self.subTest(role=role.slug):
                response = self.client.post("/api/staff/", self.payload(account_role=role.pk), format="multipart")
                self.assertEqual(response.status_code, 400, response.data)
        self.assertFalse(Staff.objects.filter(tenant=self.tenant).exists())

    def test_list_and_details_are_tenant_scoped_and_hide_passwords(self):
        staff, _ = self.create_staff()
        other = Staff.objects.create(tenant=self.other_tenant, name="Other", role="Office", phone_number="0700")
        response = self.client.get("/api/staff/")
        self.assertEqual([row["id"] for row in response.data], [staff.pk])
        self.assertNotIn("password", response.data[0])
        self.assertEqual(self.client.get(f"/api/staff/{other.pk}/").status_code, 404)
        response = self.client.put(f"/api/staff/{staff.pk}/", {"tenant": self.other_tenant.pk}, format="multipart")
        self.assertEqual(response.status_code, 200, response.data)
        staff.refresh_from_db()
        self.assertEqual(staff.tenant_id, self.tenant.pk)

    def test_role_options_exclude_reserved_foreign_and_inactive_roles(self):
        Role.objects.create(tenant=self.tenant, name="Disabled", slug="disabled", is_active=False)
        response = self.client.get("/api/staff/account-options/")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual({row["id"] for row in response.data},
            {self.access_role.pk, Role.objects.get(tenant=self.tenant, slug="admin").pk})

    def limited_user(self, *codes):
        role = Role.objects.create(tenant=self.tenant, name="Limited", slug="limited")
        role.permissions.set(RBACPermission.objects.filter(code__in=codes))
        return User.objects.create_user(username="limited-staff-editor", tenant=self.tenant, role=role)

    def test_staff_permission_alone_cannot_create_a_login(self):
        user = self.limited_user("staff.view", "staff.create", "staff.update")
        self.client.force_authenticate(user)
        response = self.client.post("/api/staff/", self.payload(), format="multipart")
        self.assertEqual(response.status_code, 403, response.data)
        self.assertFalse(Staff.objects.filter(tenant=self.tenant).exists())
        self.assertEqual(self.client.get("/api/staff/account-options/").status_code, 403)

    def test_account_edits_require_the_corresponding_user_permissions(self):
        staff, _ = self.create_staff()
        user = self.limited_user("staff.view", "staff.update")
        new_role = Role.objects.create(tenant=self.tenant, name="Other office", slug="other-office")
        self.client.force_authenticate(user)
        for changes in ({"username": "changed"}, {"password": "Changed-8642!"},
                        {"account_role": new_role.pk}, {"account_is_active": False}):
            with self.subTest(changes=changes):
                response = self.client.put(f"/api/staff/{staff.pk}/", changes, format="multipart")
                self.assertEqual(response.status_code, 403, response.data)
        response = self.client.put(f"/api/staff/{staff.pk}/", {"phone_number": "0799000000"}, format="multipart")
        self.assertEqual(response.status_code, 200, response.data)
        staff.user.refresh_from_db()
        self.assertEqual(staff.user.phone, "0799000000")

    def test_disabled_account_cannot_log_in(self):
        staff, _ = self.create_staff(account_is_active=False)
        self.assertFalse(staff.user.is_active)
        self.assertTrue(staff.user.is_deactivated)
        response = self.client.post("/api/token/", {"username": "sara-office", "password": "Staff-8642!"}, format="json")
        self.assertEqual(response.status_code, 401, response.data)

    def test_deleting_staff_revokes_login_and_retains_account(self):
        staff, _ = self.create_staff()
        account_id = staff.user_id
        response = self.client.delete(f"/api/staff/{staff.pk}/")
        self.assertEqual(response.status_code, 204, response.data)
        self.assertFalse(Staff.objects.filter(pk=staff.pk).exists())
        user = User.objects.get(pk=account_id)
        self.assertFalse(user.is_active)
        self.assertTrue(user.is_deactivated)

    def test_deleting_account_preserves_staff_profile(self):
        staff, _ = self.create_staff()
        staff.user.delete()
        staff.refresh_from_db()
        self.assertIsNone(staff.user_id)

    def test_deleting_staff_preserves_salary_history_and_account_status(self):
        staff, _ = self.create_staff()
        create_profile(actor=self.admin, staff=staff)
        response = self.client.delete(f"/api/staff/{staff.pk}/")
        self.assertEqual(response.status_code, 400, response.data)
        staff.refresh_from_db()
        self.assertTrue(staff.user.is_active)
