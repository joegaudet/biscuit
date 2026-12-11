"""How the client tells the server who the caller is."""

from __future__ import annotations

import itertools
import logging
import traceback

import pytest

from biscuit_django import (
    ApiError,
    BiscuitClient,
    BiscuitConnectionError,
    ConfigurationError,
    Request,
    Token,
)

from .conftest import StubServer
from .settings import BISCUIT_TEST_SECRET


def bearer(stub: StubServer) -> str:
    scheme, value = stub.last.headers["authorization"].split()
    assert scheme == "Bearer"
    return value


def test_a_signed_token_for_the_tenant_and_the_user(
    client: BiscuitClient, stub: StubServer, token: Token
) -> None:
    client.connectors.list()
    payload = token.verify(bearer(stub))
    assert (payload["tenant"], payload["sub"], payload["aud"]) == ("acme", "42", "biscuit")


def test_a_new_token_for_each_request(
    client: BiscuitClient, stub: StubServer, monkeypatch: pytest.MonkeyPatch
) -> None:
    clock = itertools.count(1_800_000_000)
    monkeypatch.setattr("biscuit_django.token.time.time", lambda: float(next(clock)))
    client.health()
    client.health()
    first, second = (r.headers["authorization"] for r in stub.requests)
    assert first != second


def test_the_auth_callable_gets_the_request(stub: StubServer) -> None:
    seen: list[Request] = []

    def auth(request: Request) -> dict[str, str]:
        seen.append(request)
        return {"x-api-key": "key-1", "x-tenant": "acme"}

    BiscuitClient(stub.base_url, auth=auth).actions.get("github.issues.list")
    assert seen == [Request("getAction", "GET", f"{stub.base_url}/actions/github.issues.list")]
    assert stub.last.headers["x-api-key"] == "key-1"
    assert stub.last.headers["x-tenant"] == "acme"
    assert stub.last.headers["accept"] == "application/json"
    assert "authorization" not in stub.last.headers


def test_the_auth_callable_runs_for_each_try(stub: StubServer) -> None:
    calls: list[int] = []

    def auth(_request: Request) -> dict[str, str]:
        calls.append(1)
        return {"x-try": str(len(calls))}

    stub.answer("health", 503)
    BiscuitClient(stub.base_url, auth=auth, sleep=lambda _: None).health()
    assert [r.headers["x-try"] for r in stub.requests] == ["1", "2"]


def test_the_auth_headers_win_over_the_static_headers(stub: StubServer) -> None:
    client = BiscuitClient(
        stub.base_url, auth=lambda _: {"x-one": "auth"}, headers={"x-one": "static", "x-two": "2"}
    )
    client.health()
    assert (stub.last.headers["x-one"], stub.last.headers["x-two"]) == ("auth", "2")


def test_no_auth_sends_no_authorization_header(stub: StubServer) -> None:
    BiscuitClient(stub.base_url).health()
    assert "authorization" not in stub.last.headers


def test_an_auth_callable_that_returns_no_mapping_is_refused(stub: StubServer) -> None:
    broken = BiscuitClient(stub.base_url, auth=lambda _: "Bearer x")  # type: ignore[arg-type,return-value]
    with pytest.raises(ConfigurationError):
        broken.health()
    assert stub.requests == []


def test_the_secret_and_the_token_are_not_in_a_repr(
    client: BiscuitClient, stub: StubServer, token: Token
) -> None:
    client.health()
    shown = "".join(
        repr(item)
        for item in (client, client.actions, token, vars(client), vars(client._transport))
    )
    assert BISCUIT_TEST_SECRET not in shown
    assert bearer(stub) not in shown
    assert "bearer" not in shown.lower()


def test_the_token_is_not_in_an_error(
    client: BiscuitClient, stub: StubServer, token: Token
) -> None:
    texts: list[str] = []
    for code in ("UNAUTHENTICATED", "INTERNAL"):
        stub.problem("runAction", code)
        try:
            client.actions.run("github.issues.create")
        except ApiError as error:
            texts += [str(error), repr(error), "".join(traceback.format_exception(error))]
    try:
        BiscuitClient("http://127.0.0.1:1/biscuit", retries=0, auth=token.auth(tenant="a")).health()
    except BiscuitConnectionError as error:
        texts.append("".join(traceback.format_exception(error)))
    assert len(texts) == 7
    joined = "".join(texts)
    assert "Bearer" not in joined and "eyJ" not in joined and BISCUIT_TEST_SECRET not in joined


def test_the_client_writes_no_log_and_no_output(
    client: BiscuitClient,
    stub: StubServer,
    caplog: pytest.LogCaptureFixture,
    capfd: pytest.CaptureFixture[str],
) -> None:
    caplog.set_level(logging.DEBUG)
    stub.problem("runAction", "UPSTREAM")
    client.health()
    with pytest.raises(ApiError):
        client.actions.run("github.issues.create")
    assert caplog.records == []
    assert capfd.readouterr() == ("", "")
