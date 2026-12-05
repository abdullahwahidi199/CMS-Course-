from datetime import timedelta
from urllib.parse import parse_qs, urlsplit

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.http import JsonResponse
from django.middleware.csrf import get_token
from django.test import Client, RequestFactory, SimpleTestCase, TestCase, override_settings
from django.urls import path
from django.views.decorators.csrf import csrf_protect
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import AccessToken, RefreshToken
from rest_framework_simplejwt.token_blacklist.models import OutstandingToken, BlacklistedToken

from back_end.domain_config import DEVELOPMENT_ORIGINS, PRODUCTION_HOSTS, PRODUCTION_ORIGINS, domain_settings
from .models import Role, Tenant, User
from .rbac import seed_permissions_and_roles
from .services.frontend_urls import frontend_url

# A non-secret fixture used only in isolated test settings.
TEST_ENV = {"DJANGO_ENV": "production", "DJANGO_SECRET_KEY": "domain-tests-only-fixture-key-with-more-than-fifty-characters-123456789"}
PRODUCTION = domain_settings(TEST_ENV)


class DomainConfigurationTests(SimpleTestCase):
    def test_both_production_hosts_and_origins_are_explicit(self):
        self.assertEqual(PRODUCTION["ALLOWED_HOSTS"], list(PRODUCTION_HOSTS))
        self.assertEqual(PRODUCTION["CORS_ALLOWED_ORIGINS"], list(PRODUCTION_ORIGINS))
        self.assertEqual(PRODUCTION["CSRF_TRUSTED_ORIGINS"], list(PRODUCTION_ORIGINS))
        self.assertFalse(PRODUCTION["CORS_ALLOW_ALL_ORIGINS"])
        self.assertFalse(PRODUCTION["CORS_ALLOW_CREDENTIALS"])
        self.assertEqual(PRODUCTION["FRONTEND_URL"], "https://edu.asanlink.com")

    def test_development_preserves_local_hosts_origins_and_http_cookies(self):
        values = domain_settings({})
        self.assertTrue(values["DEBUG"])
        self.assertIn("localhost", values["ALLOWED_HOSTS"])
        self.assertIn("127.0.0.1", values["ALLOWED_HOSTS"])
        self.assertTrue(set(DEVELOPMENT_ORIGINS).issubset(values["CORS_ALLOWED_ORIGINS"]))
        self.assertTrue(set(DEVELOPMENT_ORIGINS).issubset(values["CSRF_TRUSTED_ORIGINS"]))
        self.assertFalse(values["SESSION_COOKIE_SECURE"])
        self.assertFalse(values["CSRF_COOKIE_SECURE"])

    def test_production_requires_a_private_strong_secret_and_disables_debug(self):
        for changes in [{"DJANGO_SECRET_KEY": ""}, {"DJANGO_SECRET_KEY": "short"}, {"DJANGO_SECRET_KEY": "x" * 60}, {"DJANGO_DEBUG": "True"}]:
            with self.subTest(changes=list(changes)), self.assertRaises(ImproperlyConfigured):
                domain_settings({**TEST_ENV, **changes})
        with self.assertRaises(ImproperlyConfigured):
            domain_settings({"DJANGO_DEBUG": "False"})

    def test_existing_secret_key_environment_alias_is_supported(self):
        values = domain_settings({"DJANGO_ENV": "production", "SECRET_KEY": TEST_ENV["DJANGO_SECRET_KEY"]})
        self.assertEqual(values["SECRET_KEY"], TEST_ENV["DJANGO_SECRET_KEY"])

    def test_wildcards_and_malformed_host_lists_are_rejected(self):
        for value in ["*", ".asanlink.com", "https://edu.asanlink.com", "edu.asanlink.com:443", "edu.asanlink.com/path", ""]:
            with self.subTest(value=value), self.assertRaises(ImproperlyConfigured):
                domain_settings({**TEST_ENV, "DJANGO_ALLOWED_HOSTS": value})

    def test_origin_configuration_rejects_wildcards_credentials_and_paths(self):
        for name in ["FRONTEND_URL", "FRONTEND_ORIGINS", "CORS_ALLOWED_ORIGINS", "CSRF_TRUSTED_ORIGINS"]:
            for value in ["https://*.asanlink.com", "http://edu.asanlink.com", "https://edu.asanlink.com/api", "https://user:pass@edu.asanlink.com", "https://edu.asanlink.com?x=1", "null"]:
                with self.subTest(name=name, value=value), self.assertRaises(ImproperlyConfigured):
                    domain_settings({**TEST_ENV, name: value})

    def test_environment_overrides_are_trimmed_deduplicated_and_used(self):
        values = domain_settings({**TEST_ENV, "DJANGO_ALLOWED_HOSTS": "edu.asanlink.com, courses.asanlink.com,edu.asanlink.com", "FRONTEND_ORIGINS": "https://portal.example.test", "FRONTEND_URL": "https://portal.example.test/"})
        self.assertEqual(values["ALLOWED_HOSTS"], list(PRODUCTION_HOSTS))
        self.assertEqual(values["FRONTEND_URL"], "https://portal.example.test")
        self.assertEqual(values["CORS_ALLOWED_ORIGINS"], ["https://portal.example.test"])
        self.assertEqual(values["CSRF_TRUSTED_ORIGINS"], ["https://portal.example.test"])

    def test_proxy_headers_are_opt_in_and_forwarded_host_is_never_trusted(self):
        self.assertIsNone(PRODUCTION["SECURE_PROXY_SSL_HEADER"])
        self.assertFalse(PRODUCTION["USE_X_FORWARDED_HOST"])
        trusted = domain_settings({**TEST_ENV, "DJANGO_TRUST_PROXY_HEADERS": "True"})
        self.assertEqual(trusted["SECURE_PROXY_SSL_HEADER"], ("HTTP_X_FORWARDED_PROTO", "https"))
        with override_settings(**PRODUCTION):
            request = RequestFactory().get("/", HTTP_HOST="courses.asanlink.com", HTTP_X_FORWARDED_HOST="evil.example", HTTP_X_FORWARDED_PROTO="https")
            self.assertFalse(request.is_secure())
            self.assertEqual(request.get_host(), "courses.asanlink.com")

    def test_invalid_boolean_environment_and_hsts_values_fail_closed(self):
        for name, value in [("DJANGO_DEBUG", "maybe"), ("DJANGO_TRUST_PROXY_HEADERS", "maybe"), ("DJANGO_SECURE_HSTS_SECONDS", "-1"), ("DJANGO_SECURE_HSTS_SECONDS", "invalid"), ("DJANGO_ENV", "unknown")]:
            with self.subTest(name=name), self.assertRaises(ImproperlyConfigured):
                domain_settings({**TEST_ENV, name: value})

    def test_account_link_helper_cannot_escape_the_canonical_frontend(self):
        with override_settings(FRONTEND_URL="https://edu.asanlink.com"):
            for value in ["https://evil.example/reset", "//evil.example/reset", "/../reset", "/reset?redirect=evil"]:
                with self.subTest(value=value), self.assertRaises(ValueError):
                    frontend_url(value)


def domain_probe(request):
    request.session["domain_probe"] = True
    return JsonResponse({"host": request.get_host(), "secure": request.is_secure(), "absolute": request.build_absolute_uri("/media/photo.png"), "csrf_token": get_token(request)})


urlpatterns = [path("api/domain-probe/", csrf_protect(domain_probe))]
HTTPS_SETTINGS = {**PRODUCTION, "SECURE_PROXY_SSL_HEADER": ("HTTP_X_FORWARDED_PROTO", "https"), "SECURE_SSL_REDIRECT": True}


@override_settings(**HTTPS_SETTINGS, ROOT_URLCONF=__name__)
class DomainMiddlewareTests(TestCase):
    def setUp(self):
        self.client = Client(enforce_csrf_checks=True)

    def test_both_hosts_serve_without_cross_domain_redirects(self):
        for host in PRODUCTION_HOSTS:
            with self.subTest(host=host):
                response = self.client.get("/api/domain-probe/", HTTP_HOST=host, secure=True)
                self.assertEqual(response.status_code, 200)
                self.assertNotIn("Location", response)
                self.assertEqual(response.json()["host"], host)
                self.assertEqual(response.json()["absolute"], f"https://{host}/media/photo.png")

    def test_unknown_host_is_rejected(self):
        response = self.client.get("/api/domain-probe/", HTTP_HOST="evil.example", secure=True)
        self.assertEqual(response.status_code, 400)

    def test_nginx_forwarded_https_preserves_host_and_avoids_redirect_loop(self):
        response = self.client.get("/api/domain-probe/", HTTP_HOST="courses.asanlink.com", HTTP_X_FORWARDED_PROTO="https", HTTP_X_FORWARDED_HOST="evil.example")
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["secure"])
        self.assertEqual(response.json()["absolute"], "https://courses.asanlink.com/media/photo.png")

    def test_http_upgrade_keeps_the_incoming_hostname(self):
        response = self.client.get("/api/domain-probe/?page=2", HTTP_HOST="courses.asanlink.com")
        self.assertEqual(response.status_code, 301)
        self.assertEqual(response["Location"], "https://courses.asanlink.com/api/domain-probe/?page=2")

    def test_production_cookies_are_secure_host_only_and_samesite_lax(self):
        response = self.client.get("/api/domain-probe/", HTTP_HOST="edu.asanlink.com", secure=True)
        for name in [settings.SESSION_COOKIE_NAME, settings.CSRF_COOKIE_NAME]:
            cookie = response.cookies[name]
            self.assertTrue(cookie["secure"])
            self.assertEqual(cookie["domain"], "")
            self.assertEqual(cookie["samesite"], "Lax")
        self.assertTrue(response.cookies[settings.SESSION_COOKIE_NAME]["httponly"])

    def test_cors_preflight_allows_both_exact_https_origins(self):
        for origin in PRODUCTION_ORIGINS:
            response = self.client.options("/api/domain-probe/", HTTP_HOST="edu.asanlink.com", HTTP_ORIGIN=origin, HTTP_ACCESS_CONTROL_REQUEST_METHOD="POST", HTTP_ACCESS_CONTROL_REQUEST_HEADERS="authorization,content-type", secure=True)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response["Access-Control-Allow-Origin"], origin)
            self.assertIn("authorization", response["Access-Control-Allow-Headers"])
            self.assertNotIn("Access-Control-Allow-Credentials", response)

    def test_cors_does_not_allow_unknown_or_http_production_origins(self):
        for origin in ["https://evil.example", "http://edu.asanlink.com", "https://edu.asanlink.com.evil.example"]:
            response = self.client.options("/api/domain-probe/", HTTP_HOST="edu.asanlink.com", HTTP_ORIGIN=origin, HTTP_ACCESS_CONTROL_REQUEST_METHOD="POST", secure=True)
            self.assertNotIn("Access-Control-Allow-Origin", response)

    def test_trusted_origin_does_not_bypass_csrf_token_requirement(self):
        response = self.client.post("/api/domain-probe/", {}, HTTP_HOST="edu.asanlink.com", HTTP_ORIGIN="https://courses.asanlink.com", secure=True)
        self.assertEqual(response.status_code, 403)

    def test_valid_csrf_token_works_for_both_trusted_origins(self):
        for origin in PRODUCTION_ORIGINS:
            token = self.client.get("/api/domain-probe/", HTTP_HOST="edu.asanlink.com", secure=True).json()["csrf_token"]
            response = self.client.post("/api/domain-probe/", {}, HTTP_HOST="edu.asanlink.com", HTTP_ORIGIN=origin, HTTP_X_CSRFTOKEN=token, secure=True)
            self.assertEqual(response.status_code, 200)

    def test_valid_csrf_token_cannot_authorize_an_untrusted_origin(self):
        token = self.client.get("/api/domain-probe/", HTTP_HOST="edu.asanlink.com", secure=True).json()["csrf_token"]
        response = self.client.post("/api/domain-probe/", {}, HTTP_HOST="edu.asanlink.com", HTTP_ORIGIN="https://evil.example", HTTP_X_CSRFTOKEN=token, secure=True)
        self.assertEqual(response.status_code, 403)

    @override_settings(**domain_settings({}))
    def test_local_development_host_and_cors_still_work(self):
        response = self.client.get("/api/domain-probe/", HTTP_HOST="localhost:8000", HTTP_ORIGIN="http://localhost:5173")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Access-Control-Allow-Origin"], "http://localhost:5173")
        self.assertFalse(response.cookies[settings.CSRF_COOKIE_NAME]["secure"])


@override_settings(**HTTPS_SETTINGS)
class DomainAuthenticationTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.tenant = Tenant.objects.create(name="Shared domain school")
        seed_permissions_and_roles(cls.tenant)
        cls.user = User.objects.create_user(username="domain-admin", password="Domain-test-password-123", tenant=cls.tenant, role=Role.objects.get(tenant=cls.tenant, slug="admin"))

    def setUp(self):
        self.client = APIClient()

    def login(self, host):
        response = self.client.post("/api/token/", {"username": "domain-admin", "password": "Domain-test-password-123"}, format="json", HTTP_HOST=host, secure=True)
        self.assertEqual(response.status_code, 200, response.data)
        return response.data

    def test_login_refresh_and_logout_work_on_both_hosts(self):
        for host in PRODUCTION_HOSTS:
            with self.subTest(host=host):
                tokens = self.login(host)
                refresh = self.client.post("/api/token/refresh/", {"refresh": tokens["refresh"]}, format="json", HTTP_HOST=host, secure=True)
                self.assertEqual(refresh.status_code, 200, refresh.data)
                self.assertIn("refresh", refresh.data)
                self.assertNotEqual(refresh.data["refresh"], tokens["refresh"])
                reused = self.client.post("/api/token/refresh/", {"refresh": tokens["refresh"]}, format="json", HTTP_HOST=host, secure=True)
                self.assertEqual(reused.status_code, 401)
                me = self.client.get("/api/auth/me/", HTTP_HOST=host, secure=True, HTTP_AUTHORIZATION="Bearer " + refresh.data["access"])
                self.assertEqual(me.status_code, 200, me.data)
                self.assertEqual(me.data["id"], self.user.pk)
                logout = self.client.post("/api/auth/logout/", {"refresh": refresh.data["refresh"]}, format="json", HTTP_HOST=host, secure=True, HTTP_AUTHORIZATION="Bearer " + refresh.data["access"])
                self.assertEqual(logout.status_code, 204)
                after_logout = self.client.post("/api/token/refresh/", {"refresh": refresh.data["refresh"]}, format="json", HTTP_HOST=host, secure=True)
                self.assertEqual(after_logout.status_code, 401)

    def test_access_token_expires_before_the_refresh_window(self):
        self.assertLess(settings.SIMPLE_JWT["ACCESS_TOKEN_LIFETIME"], settings.SIMPLE_JWT["REFRESH_TOKEN_LIFETIME"])
        token = RefreshToken.for_user(self.user)
        self.assertLess(token.access_token["exp"], token["exp"])

    def test_refresh_restores_access_after_access_token_has_expired(self):
        tokens = self.login("edu.asanlink.com")
        expired_access = AccessToken(tokens["access"])
        expired_access.set_exp(lifetime=timedelta(seconds=-1))
        denied = self.client.get("/api/auth/me/", HTTP_HOST="edu.asanlink.com", secure=True,
                                 HTTP_AUTHORIZATION="Bearer " + str(expired_access))
        self.assertIn(denied.status_code, (401, 403))
        response = self.client.post("/api/token/refresh/", {"refresh": tokens["refresh"]}, format="json",
            HTTP_HOST="edu.asanlink.com", secure=True, HTTP_AUTHORIZATION="Bearer " + str(expired_access))
        self.assertEqual(response.status_code, 200, response.data)
        me = self.client.get("/api/auth/me/", HTTP_HOST="edu.asanlink.com", secure=True,
                             HTTP_AUTHORIZATION="Bearer " + response.data["access"])
        self.assertEqual(me.status_code, 200, me.data)
        self.assertEqual(me.data["id"], self.user.pk)
        renewed = RefreshToken(response.data["refresh"])
        self.assertTrue(OutstandingToken.objects.filter(jti=renewed["jti"]).exists())

    def test_logout_revokes_refresh_even_with_expired_access(self):
        tokens = self.login("edu.asanlink.com")
        expired_access = AccessToken(tokens["access"])
        expired_access.set_exp(lifetime=timedelta(seconds=-1))
        response = self.client.post("/api/auth/logout/", {"refresh": tokens["refresh"]}, format="json",
            HTTP_HOST="edu.asanlink.com", secure=True, HTTP_AUTHORIZATION="Bearer " + str(expired_access))
        self.assertEqual(response.status_code, 204)
        response = self.client.post("/api/token/refresh/", {"refresh": tokens["refresh"]}, format="json",
                                    HTTP_HOST="edu.asanlink.com", secure=True)
        self.assertEqual(response.status_code, 401, response.data)

    def test_logout_accepts_refresh_without_access_and_repeated_logout_is_safe(self):
        tokens = self.login("edu.asanlink.com")
        for refresh in (tokens["refresh"], tokens["refresh"], "invalid-token", ""):
            response = self.client.post("/api/auth/logout/", {"refresh": refresh}, format="json",
                                        HTTP_HOST="edu.asanlink.com", secure=True)
            self.assertEqual(response.status_code, 204)
        response = self.client.post("/api/token/refresh/", {"refresh": tokens["refresh"]}, format="json",
                                    HTTP_HOST="edu.asanlink.com", secure=True)
        self.assertEqual(response.status_code, 401, response.data)

    def test_tokens_issued_before_blacklist_tracking_can_rotate_once(self):
        legacy = RefreshToken()
        legacy["user_id"] = self.user.pk
        self.assertFalse(OutstandingToken.objects.filter(jti=legacy["jti"]).exists())
        response = self.client.post("/api/token/refresh/", {"refresh": str(legacy)}, format="json",
                                    HTTP_HOST="edu.asanlink.com", secure=True)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(BlacklistedToken.objects.filter(token__jti=legacy["jti"]).exists())
        reused = self.client.post("/api/token/refresh/", {"refresh": str(legacy)}, format="json",
                                  HTTP_HOST="edu.asanlink.com", secure=True)
        self.assertEqual(reused.status_code, 401, reused.data)

    def test_expired_refresh_token_is_rejected(self):
        expired = RefreshToken.for_user(self.user)
        expired.set_exp(lifetime=timedelta(seconds=-1))
        response = self.client.post("/api/token/refresh/", {"refresh": str(expired)}, format="json",
                                    HTTP_HOST="edu.asanlink.com", secure=True)
        self.assertEqual(response.status_code, 401, response.data)

    def test_inactive_user_cannot_refresh_an_existing_session(self):
        tokens = self.login("edu.asanlink.com")
        self.user.is_active = False
        self.user.save(update_fields=["is_active"])
        response = self.client.post("/api/token/refresh/", {"refresh": tokens["refresh"]}, format="json",
                                    HTTP_HOST="edu.asanlink.com", secure=True)
        self.assertEqual(response.status_code, 401, response.data)

    def test_same_jwt_and_account_work_on_the_secondary_domain(self):
        tokens = self.login("edu.asanlink.com")
        response = self.client.get("/api/auth/me/", HTTP_HOST="courses.asanlink.com", secure=True, HTTP_AUTHORIZATION="Bearer " + tokens["access"])
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["id"], self.user.pk)
        self.assertEqual(response.data["tenant"]["id"], self.tenant.pk)
        self.assertEqual(Tenant.objects.count(), 1)

    def test_anonymous_and_expired_token_access_remains_denied(self):
        response = self.client.get("/api/auth/me/", HTTP_HOST="edu.asanlink.com", secure=True)
        self.assertIn(response.status_code, [401, 403])
        token = AccessToken.for_user(self.user)
        token.set_exp(lifetime=timedelta(seconds=-1))
        response = self.client.get("/api/auth/me/", HTTP_HOST="courses.asanlink.com", secure=True, HTTP_AUTHORIZATION="Bearer " + str(token))
        self.assertIn(response.status_code, [401, 403])
        self.assertEqual(str(response.data["code"]), "token_not_valid")

    def test_session_authenticated_writes_still_require_csrf(self):
        client = APIClient(enforce_csrf_checks=True)
        client.force_login(self.user)
        response = client.post("/api/auth/change-password/", {"current_password": "Domain-test-password-123", "new_password": "Other-password-123"}, format="json", HTTP_HOST="edu.asanlink.com", HTTP_ORIGIN="https://edu.asanlink.com", secure=True)
        self.assertEqual(response.status_code, 403)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("Domain-test-password-123"))

    def test_password_reset_link_uses_canonical_origin_and_existing_api(self):
        response = self.client.post("/api/auth/forgot-password/", {"username": "domain-admin"}, format="json", HTTP_HOST="courses.asanlink.com", secure=True)
        self.assertEqual(response.status_code, 200, response.data)
        link = urlsplit(response.data["reset_url"])
        self.assertEqual((link.scheme, link.netloc, link.path), ("https", "edu.asanlink.com", "/auth/reset-password"))
        self.assertEqual(link.query, "")
        credentials = {key: values[0] for key, values in parse_qs(link.fragment).items()}
        result = self.client.post("/api/auth/reset-password/", {**credentials, "new_password": "Reset-password-123"}, format="json", HTTP_HOST="edu.asanlink.com", secure=True)
        self.assertEqual(result.status_code, 200, result.data)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("Reset-password-123"))
        repeated = self.client.post("/api/auth/reset-password/", {**credentials, "new_password": "Another-password-123"}, format="json", HTTP_HOST="courses.asanlink.com", secure=True)
        self.assertEqual(repeated.status_code, 400)

    @override_settings(FRONTEND_URL="https://courses.asanlink.com")
    def test_canonical_frontend_can_be_changed_without_host_redirects(self):
        response = self.client.post("/api/auth/forgot-password/", {"username": "domain-admin"}, format="json", HTTP_HOST="edu.asanlink.com", secure=True)
        self.assertEqual(urlsplit(response.data["reset_url"]).netloc, "courses.asanlink.com")

    def test_absolute_pagination_links_preserve_request_hostname(self):
        Role.objects.bulk_create([Role(tenant=self.tenant, name=f"Extra role {index}", slug=f"extra-{index}") for index in range(26)])
        tokens = self.login("courses.asanlink.com")
        response = self.client.get("/api/v1/roles/", HTTP_HOST="courses.asanlink.com", HTTP_X_FORWARDED_PROTO="https", HTTP_AUTHORIZATION="Bearer " + tokens["access"])
        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(response.data["next"].startswith("https://courses.asanlink.com/api/v1/roles/"))

    def test_public_sitemap_preserves_each_domain_without_tenant_switching(self):
        for host in PRODUCTION_HOSTS:
            response = self.client.get(f"/api/public/sites/{self.tenant.public_slug}/sitemap.xml", HTTP_HOST=host, secure=True)
            self.assertEqual(response.status_code, 200)
            self.assertIn(f"https://{host}/{self.tenant.public_slug}".encode(), response.content)
