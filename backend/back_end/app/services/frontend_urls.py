"""Account links use the configured frontend, never an untrusted request host."""
from urllib.parse import urlencode, urlsplit
from django.conf import settings


def frontend_url(path, *, query=None, fragment=None):
    parsed = urlsplit(path)
    if (
        not path.startswith("/") or parsed.scheme or parsed.netloc or parsed.query or parsed.fragment
        or "\\" in path or ".." in parsed.path.split("/")
        or any(char.isspace() for char in path)
    ):
        raise ValueError("Frontend link paths must be root-relative and cannot change the configured origin.")
    result = settings.FRONTEND_URL.rstrip("/") + path
    if query:
        result += "?" + urlencode(query)
    if fragment:
        result += "#" + urlencode(fragment)
    return result
