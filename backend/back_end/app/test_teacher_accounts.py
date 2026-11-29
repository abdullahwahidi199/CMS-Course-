from unittest.mock import patch

from django.test import TestCase
from rest_framework.test import APIClient

from .models import RBACPermission, Role, Teachers, Tenant, User
from .rbac import effective_permission_codes, seed_missing_permissions, seed_permissions_and_roles
from .services.teacher_service import create_teacher


class TeacherAccountRoleTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        # Permission rows already exist globally, as they do for an older center.
        cls.catalog_tenant = Tenant.objects.create(name="Existing catalog center")
        cls.permissions = seed_permissions_and_roles(cls.catalog_tenant)
        cls.tenant = Tenant.objects.create(name="Teacher account center")
        cls.admin_role = Role.objects.create(tenant=cls.tenant, name="Admin", slug="admin", is_system=True)
        cls.admin_role.permissions.set(cls.permissions.values())
        cls.admin = User.objects.create_user(
            username="teacher-role-admin", password="Admin-8642!", tenant=cls.tenant, role=cls.admin_role
        )

    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(self.admin)

    def payload(self, username="new-teacher", **changes):
        return {
            "username": username,
            "password": "Teacher-8642!",
            "full_name": "New Teacher",
            "email_address": f"{username}@example.com",
            "phone_number": "0700000000",
            "subject": "English",
            "department": "Languages",
            **changes,
        }

    def make_role(self, **changes):
        return Role.objects.create(
            tenant=self.tenant, name="Teaching team", slug="teacher",
            description="Existing customized role", is_system=True, **changes
        )

    def role_snapshot(self, role):
        role.refresh_from_db()
        return {
            "fields": Role.objects.filter(pk=role.pk).values().get(),
            "permissions": set(role.permissions.values_list("id", flat=True)),
            "users": set(role.users.values_list("id", flat=True)),
        }

    def create_via_api(self, **changes):
        response = self.client.post("/api/teachers/", self.payload(**changes), format="json")
        self.assertEqual(response.status_code, 201, response.data)
        return Teachers.objects.select_related("user__role").get(pk=response.data["id"])

    def test_me_provisions_missing_tenant_roles_when_global_permissions_already_exist(self):
        self.assertFalse(Role.objects.filter(tenant=self.tenant, slug="teacher").exists())
        response = self.client.get("/api/auth/me/")
        self.assertEqual(response.status_code, 200)
        role = Role.objects.get(tenant=self.tenant, slug="teacher")
        self.assertTrue(role.is_system)
        self.assertEqual(role.default_dashboard, "/teacher/dashboard")
        codes = set(role.permissions.values_list("code", flat=True))
        self.assertTrue({"batches.view", "students.view", "attendance.mark", "assessments.grade"}.issubset(codes))
        self.assertFalse({"users.manage", "roles.manage", "fees.manage"} & codes)

    def test_role_list_and_matrix_include_teacher_without_manual_role_creation(self):
        for path in ["/api/v1/roles/", "/api/v1/roles/matrix/"]:
            response = self.client.get(path)
            self.assertEqual(response.status_code, 200, response.data)
            rows = response.data.get("roles", response.data.get("results", [])) if isinstance(response.data, dict) else response.data
            self.assertIn("teacher", {row["slug"] for row in rows})
        self.assertEqual(Role.objects.filter(tenant=self.tenant, slug="teacher").count(), 1)

    def test_adding_teacher_creates_linked_login_and_assigns_tenant_teacher_role(self):
        teacher = self.create_via_api()
        self.assertEqual(teacher.user.tenant_id, self.tenant.pk)
        self.assertEqual(teacher.user.teacher_profile.pk, teacher.pk)
        self.assertEqual(teacher.user.role.tenant_id, self.tenant.pk)
        self.assertEqual(teacher.user.role.slug, "teacher")
        self.assertEqual(teacher.user.username, "new-teacher")
        self.assertTrue(teacher.user.check_password("Teacher-8642!"))
        self.assertNotEqual(teacher.user.password, "Teacher-8642!")

    def test_new_login_returns_teacher_workspace_role_profile_and_permissions(self):
        teacher = self.create_via_api()
        client = APIClient()
        login = client.post("/api/token/", {"username": "new-teacher", "password": "Teacher-8642!"})
        self.assertEqual(login.status_code, 200, login.data)
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {login.data['access']}")
        response = client.get("/api/auth/me/")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["role_slug"], "teacher")
        self.assertEqual(response.data["role_details"]["id"], teacher.user.role_id)
        self.assertEqual(response.data["teacher_profile"]["id"], teacher.pk)
        self.assertIn("batches.view", response.data["permissions"])
        self.assertEqual(client.get("/api/v1/users/").status_code, 403)
        self.assertEqual(client.get("/api/v1/roles/").status_code, 403)

    def test_existing_customized_role_and_account_links_survive_new_teacher_creation(self):
        role = self.make_role()
        role.permissions.set([self.permissions["dashboard.view"], self.permissions["users.view"], self.permissions["batches.view"]])
        existing_user = User.objects.create_user(
            username="existing-teacher", password="Existing-8642!", tenant=self.tenant, role=role
        )
        existing = Teachers.objects.create(
            tenant=self.tenant, user=existing_user, full_name="Existing Teacher",
            email_address="existing@example.com", phone_number="0700000001", subject="English"
        )
        snapshot = self.role_snapshot(role)
        created = self.create_via_api()
        existing.refresh_from_db()
        existing_user.refresh_from_db()
        self.assertEqual(created.user.role_id, role.pk)
        self.assertEqual(existing.user_id, existing_user.pk)
        self.assertEqual(existing_user.role_id, role.pk)
        current = self.role_snapshot(role)
        self.assertEqual(current["fields"], snapshot["fields"])
        self.assertEqual(current["permissions"], snapshot["permissions"])
        self.assertEqual(current["users"], snapshot["users"] | {created.user_id})
        self.assertTrue(existing_user.check_password("Existing-8642!"))

    def test_repeated_setup_preserves_existing_role_even_with_no_permissions(self):
        role = self.make_role()
        snapshot = self.role_snapshot(role)
        seed_missing_permissions(self.tenant, self.admin)
        seed_missing_permissions(self.tenant, self.admin)
        seed_permissions_and_roles(self.tenant, self.admin)
        self.assertEqual(self.role_snapshot(role), snapshot)

    def test_incomplete_permission_catalog_does_not_reset_existing_teacher_permissions(self):
        role = self.make_role()
        role.permissions.set([self.permissions["dashboard.view"], self.permissions["users.view"]])
        before = self.role_snapshot(role)
        self.permissions["expenses.manage_categories"].delete()
        seed_missing_permissions(self.tenant, self.admin)
        self.assertEqual(self.role_snapshot(role), before)
        self.assertTrue(RBACPermission.objects.filter(code="expenses.manage_categories").exists())

    def test_inactive_default_role_is_not_reactivated_or_replaced(self):
        role = self.make_role(is_active=False)
        role.permissions.set([self.permissions["dashboard.view"]])
        before = self.role_snapshot(role)
        response = self.client.post("/api/teachers/", self.payload(), format="json")
        self.assertEqual(response.status_code, 400, response.data)
        self.assertIn("inactive or archived", str(response.data))
        self.assertEqual(self.role_snapshot(role), before)
        self.assertFalse(User.objects.filter(username="new-teacher").exists())

    def test_archived_default_role_is_not_restored_implicitly(self):
        role = self.make_role(is_archived=True)
        before = self.role_snapshot(role)
        response = self.client.post("/api/teachers/", self.payload(), format="json")
        self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(self.role_snapshot(role), before)

    def test_global_teacher_role_and_its_accounts_are_preserved(self):
        global_role = Role.objects.create(name="Legacy Teacher", slug="teacher", is_system=True)
        global_role.permissions.set([self.permissions["reports.view"]])
        legacy_user = User.objects.create_user(
            username="legacy-teacher", password="Legacy-8642!", tenant=self.tenant, role=global_role
        )
        snapshot = self.role_snapshot(global_role)
        created = self.create_via_api()
        self.assertNotEqual(created.user.role_id, global_role.pk)
        self.assertEqual(created.user.role.tenant_id, self.tenant.pk)
        legacy_user.refresh_from_db()
        self.assertEqual(legacy_user.role_id, global_role.pk)
        self.assertEqual(self.role_snapshot(global_role), snapshot)

    def test_creation_does_not_accept_a_role_from_the_request_or_another_center(self):
        foreign_role = Role.objects.get(tenant=self.catalog_tenant, slug="admin")
        teacher = self.create_via_api(role=foreign_role.pk)
        self.assertEqual(teacher.user.role.slug, "teacher")
        self.assertEqual(teacher.user.role.tenant_id, self.tenant.pk)

    def test_invalid_password_rolls_back_account_profile_and_new_default_roles(self):
        response = self.client.post("/api/teachers/", self.payload(password="short"), format="json")
        self.assertEqual(response.status_code, 400, response.data)
        self.assertFalse(User.objects.filter(username="new-teacher").exists())
        self.assertFalse(Teachers.objects.filter(tenant=self.tenant).exists())
        self.assertFalse(Role.objects.filter(tenant=self.tenant, slug="teacher").exists())

    def test_profile_failure_rolls_back_the_new_login_account(self):
        seed_missing_permissions(self.tenant)
        count = User.objects.count()
        with patch("app.services.teacher_service.Teachers.objects.create", side_effect=RuntimeError("profile failure")):
            with self.assertRaisesMessage(RuntimeError, "profile failure"):
                create_teacher(
                    tenant=self.tenant, username="failed-profile", password="Teacher-8642!",
                    full_name="Failed Teacher", email="failed@example.com"
                )
        self.assertEqual(User.objects.count(), count)

    def test_default_teacher_role_cannot_be_deleted_or_have_its_slug_changed(self):
        role = self.make_role()
        before = self.role_snapshot(role)
        renamed = self.client.patch(f"/api/v1/roles/{role.pk}/", {"slug": "instructor"}, format="json")
        deleted = self.client.delete(f"/api/v1/roles/{role.pk}/")
        self.assertEqual(renamed.status_code, 400, renamed.data)
        self.assertEqual(deleted.status_code, 403, deleted.data)
        self.assertEqual(self.role_snapshot(role), before)

    def test_default_teacher_role_name_description_and_permissions_remain_editable(self):
        role = self.make_role()
        response = self.client.patch(
            f"/api/v1/roles/{role.pk}/", {"name": "Teaching team", "description": "Our teachers"}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.data)
        response = self.client.post(
            "/api/v1/roles/set-permission/",
            {"role": role.pk, "permission": self.permissions["batches.view"].pk, "enabled": True}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.data)
        expected = self.role_snapshot(role)
        teacher = self.create_via_api()
        self.assertEqual(effective_permission_codes(teacher.user), {"batches.view"})
        after = self.role_snapshot(role)
        self.assertEqual(after["fields"], expected["fields"])
        self.assertEqual(after["permissions"], expected["permissions"])

    def test_reserved_teacher_role_cannot_be_created_or_cloned_over_the_default(self):
        response = self.client.post("/api/v1/roles/", {"name": "Teacher", "slug": "teacher"}, format="json")
        self.assertEqual(response.status_code, 400, response.data)
        seed_missing_permissions(self.tenant)
        role = Role.objects.get(tenant=self.tenant, slug="teacher")
        response = self.client.post(f"/api/v1/roles/{self.admin_role.pk}/clone/", {"name": "Teacher"}, format="json")
        self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(Role.objects.get(tenant=self.tenant, slug="teacher").pk, role.pk)

    def test_new_center_has_default_teacher_role_before_any_teacher_is_added(self):
        super_role = Role.objects.create(name="Super Admin", slug="super-admin", is_system=True)
        super_user = User.objects.create_user(username="super-teacher-test", password="Super-8642!", role=super_role)
        self.client.force_authenticate(super_user)
        response = self.client.post(
            "/api/create-tenant/",
            {"name": "Fresh center", "username": "fresh-center-admin", "password": "Admin-8642!"}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.data)
        role = Role.objects.get(tenant_id=response.data["tenant_id"], slug="teacher")
        self.assertTrue(role.permissions.filter(code="batches.view").exists())
        admin = User.objects.get(pk=response.data["admin_id"])
        self.assertIn("roles.view", effective_permission_codes(admin))
        self.assertFalse(Teachers.objects.filter(tenant_id=response.data["tenant_id"]).exists())


    def test_permission_checkbox_changes_survive_role_reads_and_account_creation(self):
        seed_missing_permissions(self.tenant)
        role = Role.objects.get(tenant=self.tenant, slug="teacher")
        response = self.client.post(
            "/api/v1/roles/set-permission/",
            {"role": role.pk, "permission": self.permissions["batches.view"].pk, "enabled": False}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertNotIn("batches.view", response.data["permission_codes"])
        self.client.get("/api/auth/me/")
        self.client.get("/api/v1/roles/matrix/")
        created = self.create_via_api()
        self.assertNotIn("batches.view", effective_permission_codes(created.user))

    def test_admin_checkbox_changes_are_not_reenabled_by_loading_the_matrix(self):
        response = self.client.post(
            "/api/v1/roles/set-permission/",
            {"role": self.admin_role.pk, "permission": self.permissions["reports.view"].pk, "enabled": False},
            format="json"
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.client.get("/api/auth/me/")
        self.client.get("/api/v1/roles/matrix/")
        self.assertFalse(self.admin_role.permissions.filter(code="reports.view").exists())

    def test_module_checkbox_saves_all_selected_permissions_in_one_request(self):
        role = self.make_role()
        role.permissions.add(self.permissions["dashboard.view"])
        selected = [self.permissions[code].pk for code in ["attendance.view", "attendance.mark", "attendance.update"]]
        response = self.client.post(
            "/api/v1/roles/set-permission/",
            {"role": role.pk, "permissions": selected, "enabled": True}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(role.permissions.count(), 4)
        response = self.client.post(
            "/api/v1/roles/set-permission/",
            {"role": role.pk, "permissions": selected, "enabled": False}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertSetEqual(set(role.permissions.values_list("code", flat=True)), {"dashboard.view"})

    def test_invalid_module_permission_rejects_the_whole_update(self):
        role = self.make_role()
        role.permissions.add(self.permissions["dashboard.view"])
        before = self.role_snapshot(role)
        response = self.client.post(
            "/api/v1/roles/set-permission/",
            {"role": role.pk, "permissions": [self.permissions["attendance.view"].pk, 999999], "enabled": True},
            format="json"
        )
        self.assertEqual(response.status_code, 400, response.data)
        self.assertEqual(self.role_snapshot(role), before)

    def test_legacy_class_permission_does_not_reenable_an_unchecked_batch_permission(self):
        role = self.make_role()
        legacy = RBACPermission.objects.create(module="classes", action="view", code="classes.view", label="Legacy classes view")
        role.permissions.add(legacy)
        response = self.client.post(
            "/api/v1/roles/set-permission/",
            {"role": role.pk, "permission": self.permissions["batches.view"].pk, "enabled": False}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertNotIn("batches.view", response.data["permission_codes"])
        self.assertIn("courses.view", response.data["permission_codes"])
        self.assertFalse(role.permissions.filter(module="classes").exists())
        seed_missing_permissions(self.tenant)
        self.assertFalse(role.permissions.filter(code="batches.view").exists())

    def test_matrix_cannot_modify_a_role_from_another_center(self):
        role = Role.objects.get(tenant=self.catalog_tenant, slug="teacher")
        before = self.role_snapshot(role)
        response = self.client.post(
            "/api/v1/roles/set-permission/",
            {"role": role.pk, "permissions": [self.permissions["batches.view"].pk], "enabled": False}, format="json"
        )
        self.assertEqual(response.status_code, 403, response.data)
        self.assertEqual(self.role_snapshot(role), before)

    def test_default_initialization_adds_teaching_access_without_removing_existing_grants_or_links(self):
        from django.apps import apps
        from django.db import connection
        from importlib import import_module
        from types import SimpleNamespace

        role = self.make_role()
        role.permissions.set([self.permissions["dashboard.view"], self.permissions["users.view"]])
        teacher = self.create_via_api()
        before = self.role_snapshot(role)
        global_role = Role.objects.create(name="Legacy Teacher", slug="teacher", is_system=True)
        missing_center = Tenant.objects.create(name="Center without a teacher role")
        migration = import_module("app.migrations.0037_teacher_default_permissions")
        migration.initialize_teacher_roles(apps, SimpleNamespace(connection=connection))
        teacher.user.refresh_from_db()
        self.assertEqual(teacher.user.role_id, role.pk)
        after = self.role_snapshot(role)
        self.assertEqual(after["fields"], before["fields"])
        self.assertEqual(after["users"], before["users"])
        self.assertTrue(before["permissions"].issubset(after["permissions"]))
        self.assertTrue(set(migration.TEACHER_PERMISSION_CODES).issubset(set(role.permissions.values_list("code", flat=True))))
        self.assertTrue(role.permissions.filter(code="users.view").exists())
        self.assertSetEqual(set(global_role.permissions.values_list("code", flat=True)), set(migration.TEACHER_PERMISSION_CODES))
        self.assertTrue(Role.objects.get(tenant=missing_center, slug="teacher").permissions.filter(code="batches.view").exists())
