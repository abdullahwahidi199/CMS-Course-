from django.test import TestCase
from rest_framework.test import APIClient

from .models import Role, Tenant, TenantPublicSiteSettings, User
from .public_serializers import TenantPublicSiteSettingsSerializer
from .rbac import seed_permissions_and_roles


class PublicSiteDefaultContentTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.tenant = Tenant.objects.create(
            name="Learning Center",
            phone="0700000000",
            email="admissions@example.com",
            address="Kabul, Afghanistan",
        )

    def test_new_public_site_has_complete_starter_content_and_real_contact_details(self):
        response = self.client.get(f"/api/public/sites/{self.tenant.public_slug}/")
        self.assertEqual(response.status_code, 200)
        settings = response.data["settings"]
        for field in ["tagline", "hero_kicker", "hero_title", "hero_subtitle", "about_body", "contact_body", "seo_description", "footer_note"]:
            with self.subTest(field=field):
                self.assertTrue(settings[field].strip())
        self.assertIn(self.tenant.name, settings["about_body"])
        self.assertIn("\n\n", settings["about_body"])
        self.assertEqual(settings["contact_phone"], self.tenant.phone)
        self.assertEqual(settings["contact_email"], self.tenant.email)
        self.assertEqual(settings["contact_address"], self.tenant.address)
        self.assertEqual(settings["hero_primary_url"], "courses")
        self.assertEqual(settings["hero_secondary_url"], "contact")
        self.assertEqual(len(settings["about_highlights"]), 4)
        self.assertEqual(response.data["courses"], [])
        self.assertEqual(response.data["announcements"], [])
        self.assertEqual(response.data["events"], [])
        self.assertEqual(response.data["achievements"], [])

    def test_existing_blank_fields_get_defaults_without_overwriting_custom_content(self):
        settings = TenantPublicSiteSettings.objects.create(
            tenant=self.tenant,
            is_published=True,
            center_name="Custom Academy",
            hero_title="A custom headline",
            contact_phone="0711111111",
            chat_enabled=False,
        )
        response = self.client.get(f"/api/public/sites/{self.tenant.public_slug}/")
        self.assertEqual(response.status_code, 200)
        content = response.data["settings"]
        self.assertEqual(content["hero_title"], "A custom headline")
        self.assertEqual(content["contact_phone"], "0711111111")
        self.assertIn("Custom Academy", content["about_body"])
        self.assertFalse(content["chat_enabled"])
        settings.refresh_from_db()
        self.assertEqual(settings.about_body, "")
        self.assertEqual(settings.about_highlights, [])

    def test_missing_contact_information_stays_empty_and_drafts_stay_private(self):
        tenant = Tenant.objects.create(name="New Center")
        settings = TenantPublicSiteSettings.objects.create(tenant=tenant, is_published=False)
        content = TenantPublicSiteSettingsSerializer(settings).data
        self.assertTrue(content["hero_subtitle"])
        self.assertEqual(content["contact_phone"], "")
        self.assertEqual(content["contact_email"], "")
        self.assertEqual(content["contact_address"], "")
        self.assertFalse(content["is_published"])
        response = self.client.get(f"/api/public/sites/{tenant.public_slug}/")
        self.assertEqual(response.status_code, 404)

    def test_manager_starts_with_editable_defaults_without_publishing(self):
        role = Role.objects.create(tenant=self.tenant, name="Admin", slug="admin")
        user = User.objects.create_user(username="site-admin", password="pass", role=role, tenant=self.tenant)
        seed_permissions_and_roles(self.tenant, user, preserve_existing=False)
        self.client.force_authenticate(user=user)
        response = self.client.get("/api/v1/online-page/settings/current/")
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data["about_body"])
        self.assertFalse(response.data["is_published"])
        saved = self.client.patch("/api/v1/online-page/settings/current/", {"hero_subtitle": "Our own introduction."}, format="json")
        self.assertEqual(saved.status_code, 200)
        self.assertEqual(saved.data["hero_subtitle"], "Our own introduction.")
        self.assertFalse(saved.data["is_published"])

    def test_long_center_names_produce_valid_editable_default_fields(self):
        settings = TenantPublicSiteSettings.objects.create(
            tenant=self.tenant,
            center_name="A" * 220,
        )
        content = TenantPublicSiteSettingsSerializer(settings).data
        editable = TenantPublicSiteSettingsSerializer(settings, data=content)
        self.assertTrue(editable.is_valid(), editable.errors)
