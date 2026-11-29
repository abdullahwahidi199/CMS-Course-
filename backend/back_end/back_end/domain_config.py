"""Environment-driven domain settings for the existing Django application."""
from urllib.parse import urlsplit

from django.core.exceptions import ImproperlyConfigured
from django.http.request import split_domain_port

PRODUCTION_HOSTS = ("edu.asanlink.com", "courses.asanlink.com")
PRODUCTION_ORIGINS = tuple(f"https://{host}" for host in PRODUCTION_HOSTS)
DEVELOPMENT_HOSTS = ("localhost", "127.0.0.1", "[::1]", "10.10.10.158", "192.168.100.71")
DEVELOPMENT_ORIGINS = tuple(
    f"http://{host}:{port}"
    for host in ("localhost", "127.0.0.1")
    for port in (5173, 5174, 4173, 3000, 8000, 8081)
)
DEVELOPMENT_SECRET_KEY = "django-insecure-development-only-use-DJANGO_SECRET_KEY-before-deployment"


def env_bool(environ, name, default=False):
    value = str(environ.get(name, default)).strip().lower()
    if value in {"1", "true", "yes", "on"}:
        return True
    if value in {"0", "false", "no", "off"}:
        return False
    raise ImproperlyConfigured(f"{name} must be true or false.")


def env_list(environ, name, default):
    raw = environ.get(name, ",".join(default))
    return list(dict.fromkeys(item.strip() for item in raw.split(",") if item.strip()))


def origin(value, name, *, https_only=False):
    try:
        parsed = urlsplit(value)
        host, _port = split_domain_port(parsed.netloc)
        valid = (
            parsed.scheme in ({"https"} if https_only else {"http", "https"})
            and host and not host.startswith(".") and (parsed.port is None or parsed.port > 0)
            and parsed.hostname and not parsed.username and not parsed.password
            and parsed.path in {"", "/"} and not parsed.query and not parsed.fragment
            and "*" not in parsed.netloc and not any(char.isspace() for char in value)
        )
    except ValueError:
        valid = False
    if not valid:
        raise ImproperlyConfigured(f"{name} must contain explicit {'HTTPS ' if https_only else 'HTTP(S) '}origins without paths, credentials, queries, fragments, or wildcards.")
    return f"{parsed.scheme}://{parsed.netloc.lower()}".rstrip("/")


def domain_settings(environ):
    environment = environ.get("DJANGO_ENV", "development").strip().lower()
    if environment not in {"development", "production", "test"}:
        raise ImproperlyConfigured("DJANGO_ENV must be development, production, or test.")
    debug = env_bool(environ, "DJANGO_DEBUG", environment != "production")
    if environment == "production" and debug:
        raise ImproperlyConfigured("DJANGO_DEBUG cannot be enabled in production.")
    secret = environ.get("DJANGO_SECRET_KEY") or environ.get("SECRET_KEY")
    if not debug and (not secret or secret.startswith("django-insecure-") or len(secret) < 50 or len(set(secret)) < 5):
        raise ImproperlyConfigured("Set DJANGO_SECRET_KEY to a private, randomly generated key of at least 50 characters before disabling debug mode.")
    hosts = env_list(environ, "DJANGO_ALLOWED_HOSTS", (*PRODUCTION_HOSTS, *(DEVELOPMENT_HOSTS if debug else ())))
    if not hosts:
        raise ImproperlyConfigured("DJANGO_ALLOWED_HOSTS cannot be empty.")
    for host in hosts:
        domain, port = split_domain_port(host)
        if not domain or port or host.startswith(".") or "*" in host or host.endswith(":"):
            raise ImproperlyConfigured("DJANGO_ALLOWED_HOSTS must contain exact hostnames or IP addresses, without schemes, ports, paths, or wildcards.")
    frontend_origins = [origin(item, "FRONTEND_ORIGINS", https_only=not debug) for item in env_list(environ, "FRONTEND_ORIGINS", PRODUCTION_ORIGINS)]
    frontend_url = origin(environ.get("FRONTEND_URL", PRODUCTION_ORIGINS[0]), "FRONTEND_URL", https_only=not debug)
    default_origins = (*frontend_origins, *(DEVELOPMENT_ORIGINS if debug else ()))
    cors_origins = [origin(item, "CORS_ALLOWED_ORIGINS", https_only=not debug) for item in env_list(environ, "CORS_ALLOWED_ORIGINS", default_origins)]
    csrf_origins = [origin(item, "CSRF_TRUSTED_ORIGINS", https_only=not debug) for item in env_list(environ, "CSRF_TRUSTED_ORIGINS", default_origins)]
    try:
        hsts_seconds = int(environ.get("DJANGO_SECURE_HSTS_SECONDS", "0"))
    except ValueError as exc:
        raise ImproperlyConfigured("DJANGO_SECURE_HSTS_SECONDS must be a non-negative integer.") from exc
    if hsts_seconds < 0:
        raise ImproperlyConfigured("DJANGO_SECURE_HSTS_SECONDS must be a non-negative integer.")
    trust_proxy = env_bool(environ, "DJANGO_TRUST_PROXY_HEADERS")
    return {
        "DEBUG": debug,
        "SECRET_KEY": secret or DEVELOPMENT_SECRET_KEY,
        "ALLOWED_HOSTS": hosts,
        "FRONTEND_URL": frontend_url,
        "FRONTEND_ORIGINS": frontend_origins,
        "CORS_ALLOW_ALL_ORIGINS": False,
        "CORS_ALLOWED_ORIGIN_REGEXES": [],
        "CORS_ALLOWED_ORIGINS": cors_origins,
        "CORS_ALLOW_CREDENTIALS": False,
        "CORS_URLS_REGEX": r"^/api(?:/|$)",
        "CSRF_TRUSTED_ORIGINS": csrf_origins,
        "SESSION_COOKIE_SECURE": not debug,
        "CSRF_COOKIE_SECURE": not debug,
        "SESSION_COOKIE_HTTPONLY": True,
        "SESSION_COOKIE_DOMAIN": None,
        "CSRF_COOKIE_DOMAIN": None,
        "SESSION_COOKIE_SAMESITE": "Lax",
        "CSRF_COOKIE_SAMESITE": "Lax",
        "SECURE_PROXY_SSL_HEADER": ("HTTP_X_FORWARDED_PROTO", "https") if trust_proxy else None,
        "USE_X_FORWARDED_HOST": False,
        "USE_X_FORWARDED_PORT": False,
        "SECURE_SSL_REDIRECT": env_bool(environ, "DJANGO_SECURE_SSL_REDIRECT"),
        "SECURE_SSL_HOST": None,
        "PREPEND_WWW": False,
        "SECURE_HSTS_SECONDS": hsts_seconds,
        "SECURE_HSTS_INCLUDE_SUBDOMAINS": False,
        "SECURE_HSTS_PRELOAD": False,
    }
