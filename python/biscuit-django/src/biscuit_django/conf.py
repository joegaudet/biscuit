"""The ``BISCUIT`` setting.

``base_url``: the URL of the Biscuit API with the base path.
``secret``: the secret that signs the caller tokens. The Node process has the same one.
``audience`` (``"biscuit"``) and ``token_ttl`` (60 seconds): the claims of a token.
``tenant_of``: ``(request) -> tenant``. ``user_id_of``: ``(request) -> user id or None``.
``auth_for``: ``(request) -> auth callable``, for your own scheme in place of the token.
``timeout``, ``retries``, ``backoff``, ``max_backoff``, ``headers``: the client options.

A text value of ``tenant_of``, ``user_id_of`` or ``auth_for`` is a dotted import path.
"""

from __future__ import annotations

from typing import Any

from django.conf import settings
from django.http import HttpRequest
from django.utils.module_loading import import_string

from .errors import ConfigurationError
from .token import Token

CALLABLES = {"tenant_of", "user_id_of", "auth_for"}
CLIENT_OPTIONS = ("headers", "timeout", "retries", "backoff", "max_backoff")
NAMES = {"base_url", "secret", "audience", "token_ttl", *CALLABLES, *CLIENT_OPTIONS}


def options() -> dict[str, Any]:
    """The ``BISCUIT`` setting. An unknown key is an error."""
    found = getattr(settings, "BISCUIT", None)
    if not isinstance(found, dict):
        raise ConfigurationError("Set the BISCUIT setting: a dict with `base_url`.")
    unknown = sorted(set(found) - NAMES)
    if unknown:
        raise ConfigurationError(f"Unknown keys in the BISCUIT setting: {', '.join(unknown)}.")
    return found


def setting(name: str, default: Any = None) -> Any:
    """One key of the ``BISCUIT`` setting. A dotted path of a callable key gives the object."""
    value = options().get(name, default)
    return import_string(value) if name in CALLABLES and isinstance(value, str) else value


def base_url() -> str:
    found = setting("base_url")
    if not found:
        raise ConfigurationError("Set `base_url` in the BISCUIT setting.")
    return str(found)


def client_options() -> dict[str, Any]:
    """The timeouts, the retries and the static headers that are set."""
    found = options()
    return {name: found[name] for name in CLIENT_OPTIONS if found.get(name) is not None}


def token() -> Token:
    """The signer of the caller tokens."""
    secret = setting("secret")
    if not secret:
        raise ConfigurationError("Set `secret` in the BISCUIT setting, or give `auth_for`.")
    return Token(secret, audience=setting("audience", "biscuit"), ttl=setting("token_ttl", 60))


def user_id_of(request: HttpRequest) -> object | None:
    """The user id of a request: from ``user_id_of``, or the key of ``request.user``."""
    custom = setting("user_id_of")
    if custom:
        return custom(request)  # type: ignore[no-any-return]
    user = getattr(request, "user", None)
    return user.pk if user is not None and user.is_authenticated else None
