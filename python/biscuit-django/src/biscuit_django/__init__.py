"""A client of the Biscuit server (the Node web process) for Django. It runs no connector."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from django.http import HttpRequest

from . import conf
from .client import NOT_CALLED, OPERATIONS, Auth, BiscuitClient, Operation, Request
from .errors import (
    ApiError,
    BiscuitConnectionError,
    BiscuitError,
    BiscuitTimeoutError,
    ConfigurationError,
    ForbiddenError,
    InvalidInputError,
    InvalidResponseError,
    NeedsReauthError,
    NoConnectionError,
    NoPolicyError,
    NotFoundError,
    RateLimitedError,
    RefusedError,
    ServerError,
    TokenError,
    UnauthenticatedError,
    UpstreamError,
)
from .token import Token
from .types import RunDone, RunPending, RunResult

__all__ = [
    "NOT_CALLED",
    "OPERATIONS",
    "ApiError",
    "Auth",
    "BiscuitClient",
    "BiscuitConnectionError",
    "BiscuitError",
    "BiscuitTimeoutError",
    "ConfigurationError",
    "ForbiddenError",
    "InvalidInputError",
    "InvalidResponseError",
    "NeedsReauthError",
    "NoConnectionError",
    "NoPolicyError",
    "NotFoundError",
    "Operation",
    "RateLimitedError",
    "RefusedError",
    "Request",
    "RunDone",
    "RunPending",
    "RunResult",
    "ServerError",
    "Token",
    "TokenError",
    "UnauthenticatedError",
    "UpstreamError",
    "client_for",
    "get_client",
]

_CACHE = "_biscuit_client"


def client_for(
    tenant: str | None = None,
    user_id: object | None = None,
    *,
    claims: Mapping[str, Any] | None = None,
    auth: Auth | None = None,
) -> BiscuitClient:
    """A client for one caller, from the ``BISCUIT`` setting. For a job or a command.

    With ``tenant``, each request has a fresh signed token. With ``auth``, each request has
    the headers of your callable. With neither, the client sends no caller.
    """
    if tenant and auth:
        raise ValueError("Give `tenant` or `auth`, not both.")
    if tenant:
        auth = conf.token().auth(tenant=tenant, user_id=user_id, claims=claims)
    return BiscuitClient(conf.base_url(), auth=auth, **conf.client_options())


def get_client(request: HttpRequest) -> BiscuitClient:
    """The client for the caller of a Django request. One for each request.

    The tenant comes from ``tenant_of``. With no tenant, this raises: the client never
    guesses one.
    """
    cached = getattr(request, _CACHE, None)
    if isinstance(cached, BiscuitClient):
        return cached
    auth_for = conf.setting("auth_for")
    if auth_for:
        client = client_for(auth=auth_for(request))
    else:
        tenant_of = conf.setting("tenant_of")
        tenant = tenant_of(request) if tenant_of else None
        if not tenant:
            raise ConfigurationError(
                "No tenant: set `tenant_of` in the BISCUIT setting, and return a tenant."
            )
        client = client_for(str(tenant), conf.user_id_of(request))
    setattr(request, _CACHE, client)
    return client
