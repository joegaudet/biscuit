"""Django settings for the tests."""

from django.http import HttpRequest

SECRET_KEY = "biscuit-django-tests"
USE_TZ = True
INSTALLED_APPS = ["django.contrib.auth", "django.contrib.contenttypes", "biscuit_django"]
DATABASES: dict[str, dict[str, str]] = {}

# A secret for the tests only.
BISCUIT_TEST_SECRET = "test-secret-test-secret-test-secret-0123"


def tenant_of(request: HttpRequest) -> str | None:
    return request.headers.get("x-org")


BISCUIT = {
    "base_url": "http://127.0.0.1:9/biscuit",
    "secret": BISCUIT_TEST_SECRET,
    "tenant_of": "tests.settings.tenant_of",
    "timeout": 12,
}
