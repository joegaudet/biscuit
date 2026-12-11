"""The errors of the client.

An answer of the server that is not 2xx is an RFC 9457 problem. Its ``code`` picks the class.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from typing import Any

from .types import InputIssue, Problem, RateLimit


class BiscuitError(Exception):
    """The parent of each error of this package."""


class ConfigurationError(BiscuitError):
    """The configuration of the client is wrong or incomplete."""


class TokenError(BiscuitError):
    """A token of ``Token`` is not valid."""


class BiscuitConnectionError(BiscuitError):
    """No answer came: the connection failed."""


class BiscuitTimeoutError(BiscuitConnectionError):
    """No answer came in time."""


class InvalidResponseError(BiscuitError):
    """A 2xx answer that is not the JSON the route promises."""


class ApiError(BiscuitError):
    """An answer that is not 2xx.

    ``code`` is the Biscuit code of the problem, or ``"UNKNOWN"`` when the answer is no problem.
    """

    def __init__(
        self, status: int, problem: Problem | None = None, headers: Mapping[str, str] | None = None
    ) -> None:
        self.status = status
        self.problem = problem
        self.code: str = problem["code"] if problem else "UNKNOWN"
        self._headers = {name.lower(): value for name, value in (headers or {}).items()}
        text = (problem.get("detail") or problem["title"]) if problem else None
        super().__init__(text or f"The request failed with status {status}.")

    @property
    def detail(self) -> str | None:
        """The text of the problem, when the server gave one."""
        return self.problem.get("detail") if self.problem else None


class InvalidInputError(ApiError):
    """INVALID_INPUT (400)."""

    @property
    def errors(self) -> list[InputIssue]:
        """Each issue: ``{"path": "/title", "message": "…"}``."""
        return list(self.problem.get("errors", [])) if self.problem else []


class UnauthenticatedError(ApiError):
    """UNAUTHENTICATED (401): the ``authenticate`` hook of the server gave no caller."""


class ForbiddenError(ApiError):
    """FORBIDDEN, CSRF or SESSION_MISMATCH (403): a check of the server said no."""


class RefusedError(ApiError):
    """REFUSED (403): the policy of the host app refused the action or the query."""


class NoPolicyError(ApiError):
    """NO_POLICY (403): a write or a query, and the server has no policy."""


class NotFoundError(ApiError):
    """NOT_FOUND (404)."""


class NoConnectionError(ApiError):
    """NO_CONNECTION (409): the tenant has no connection for this connector."""


class NeedsReauthError(ApiError):
    """NEEDS_REAUTH (409): the person must connect the service again."""


class RateLimitedError(ApiError):
    """RATE_LIMITED (429)."""

    @property
    def retry_after(self) -> float | None:
        """The seconds to wait, from the ``Retry-After`` header."""
        return parse_retry_after(self._headers.get("retry-after"))

    @property
    def rate_limit(self) -> RateLimit | None:
        return self.problem.get("rateLimit") if self.problem else None


class UpstreamError(ApiError):
    """UPSTREAM (502): the service failed."""

    @property
    def upstream_status(self) -> int | None:
        """The HTTP status of the service, when known."""
        return self.problem.get("upstreamStatus") if self.problem else None


class ServerError(ApiError):
    """CONFIG or INTERNAL (500), and each other 5xx answer."""


BY_CODE: dict[str, type[ApiError]] = {
    "INVALID_INPUT": InvalidInputError,
    "UNAUTHENTICATED": UnauthenticatedError,
    "FORBIDDEN": ForbiddenError,
    "CSRF": ForbiddenError,
    "SESSION_MISMATCH": ForbiddenError,
    "REFUSED": RefusedError,
    "NO_POLICY": NoPolicyError,
    "NOT_FOUND": NotFoundError,
    "NO_CONNECTION": NoConnectionError,
    "NEEDS_REAUTH": NeedsReauthError,
    "RATE_LIMITED": RateLimitedError,
    "UPSTREAM": UpstreamError,
    "CONFIG": ServerError,
    "INTERNAL": ServerError,
}


def problem_of(body: bytes | str) -> Problem | None:
    """The problem document, or ``None`` when the body is not one."""
    try:
        parsed: Any = json.loads(body)
    except ValueError:
        return None
    if (
        isinstance(parsed, dict)
        and isinstance(parsed.get("code"), str)
        and isinstance(parsed.get("title"), str)
    ):
        found: Problem = parsed  # type: ignore[assignment]
        return found
    return None


def error_from_response(status: int, body: bytes | str, headers: Mapping[str, str]) -> ApiError:
    """The error of an answer."""
    problem = problem_of(body)
    fallback = ServerError if status >= 500 else ApiError
    return BY_CODE.get(problem["code"] if problem else "", fallback)(status, problem, headers)


def parse_retry_after(value: str | None, now: datetime | None = None) -> float | None:
    """``Retry-After`` in seconds: a number, or an HTTP date."""
    if not value:
        return None
    try:
        return max(float(value), 0.0)
    except ValueError:
        pass
    try:
        at = parsedate_to_datetime(value)
    except (TypeError, ValueError):
        return None
    if at.tzinfo is None:
        at = at.replace(tzinfo=UTC)
    return max((at - (now or datetime.now(UTC))).total_seconds(), 0.0)
