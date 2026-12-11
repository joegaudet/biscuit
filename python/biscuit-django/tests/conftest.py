"""The stub server, and a client of it."""

from __future__ import annotations

import json
import threading
import time
from collections import defaultdict, deque
from collections.abc import Iterator
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import pytest

from biscuit_django import BiscuitClient, Token

from . import openapi
from .settings import BISCUIT_TEST_SECRET

BASE_PATH = "/biscuit"


@dataclass(frozen=True)
class Seen:
    """One request that the stub got."""

    operation: str | None
    method: str
    path: str
    query: str | None
    headers: dict[str, str]
    body: bytes | None

    @property
    def json(self) -> Any:
        assert self.body is not None
        return json.loads(self.body)


@dataclass(frozen=True)
class Answer:
    status: int
    body: Any = None
    headers: dict[str, str] = field(default_factory=dict)
    delay: float = 0.0


class StubServer:
    """A local HTTP server that answers as the Biscuit server does.

    It finds the operation of a request in the OpenAPI document, and answers with the fixture
    of that operation. It keeps each request, so that a test can check what the client sent.
    """

    def __init__(self) -> None:
        self.requests: list[Seen] = []
        self._queued: defaultdict[str, deque[Answer]] = defaultdict(deque)
        stub = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def handle_one(self) -> None:
                stub.handle(self)

            do_GET = do_POST = do_DELETE = do_PUT = do_PATCH = handle_one

            def log_message(self, format: str, *args: Any) -> None:
                pass

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self._server.daemon_threads = True
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()

    @property
    def base_url(self) -> str:
        return f"http://127.0.0.1:{self._server.server_address[1]}{BASE_PATH}"

    @property
    def last(self) -> Seen:
        return self.requests[-1]

    def stop(self) -> None:
        self._server.shutdown()
        self._server.server_close()

    def reset(self) -> None:
        self.requests.clear()
        self._queued.clear()

    def answer(
        self,
        operation: str,
        status: int,
        body: Any = None,
        headers: dict[str, str] | None = None,
        delay: float = 0.0,
    ) -> None:
        """The next answer of an operation. Without one, the answer is the 2xx fixture."""
        self._queued[operation].append(Answer(status, body, headers or {}, delay))

    def problem(self, operation: str, code: str, headers: dict[str, str] | None = None) -> None:
        """The next answer of an operation is the problem fixture of a code."""
        body = openapi.fixtures()["problems"][code]
        self.answer(
            operation,
            body["status"],
            body,
            {"content-type": "application/problem+json", **(headers or {})},
        )

    def handle(self, handler: BaseHTTPRequestHandler) -> None:
        path, _, query = handler.path.partition("?")
        length = int(handler.headers.get("content-length") or 0)
        body = handler.rfile.read(length) if length else None
        route = (
            openapi.match(handler.command, path.removeprefix(BASE_PATH))
            if path.startswith(BASE_PATH)
            else None
        )
        headers = {name.lower(): value for name, value in handler.headers.items()}
        self.requests.append(
            Seen(route.id if route else None, handler.command, path, query or None, headers, body)
        )
        if route is None:
            answer = Answer(
                404,
                openapi.fixtures()["problems"]["NOT_FOUND"],
                {"content-type": "application/problem+json"},
            )
        elif self._queued[route.id]:
            answer = self._queued[route.id].popleft()
        else:
            status, fixture = next(iter(openapi.fixtures()["responses"][route.id].items()))
            answer = Answer(int(status), fixture)
        self._write(handler, answer)

    def _write(self, handler: BaseHTTPRequestHandler, answer: Answer) -> None:
        if answer.delay:
            time.sleep(answer.delay)
        if answer.body is None:
            data = b""
        elif isinstance(answer.body, str):
            data = answer.body.encode()
        else:
            data = json.dumps(answer.body).encode()
        try:
            handler.send_response(answer.status)
            for name, value in {"content-type": "application/json", **answer.headers}.items():
                handler.send_header(name, value)
            if answer.status != 204:
                handler.send_header("content-length", str(len(data)))
            handler.end_headers()
            if answer.status != 204:
                handler.wfile.write(data)
        except OSError:
            # The client left: a timeout test.
            pass


@pytest.fixture(scope="session")
def stub_server() -> Iterator[StubServer]:
    server = StubServer()
    yield server
    server.stop()


@pytest.fixture
def stub(stub_server: StubServer) -> StubServer:
    stub_server.reset()
    return stub_server


@pytest.fixture
def token() -> Token:
    return Token(BISCUIT_TEST_SECRET)


@pytest.fixture
def sleeps() -> list[float]:
    """Each wait between two tries."""
    return []


@pytest.fixture
def client(stub: StubServer, token: Token, sleeps: list[float]) -> BiscuitClient:
    return BiscuitClient(
        stub.base_url, auth=token.auth(tenant="acme", user_id="42"), sleep=sleeps.append
    )


def fixture(operation: str, status: int | str) -> Any:
    return openapi.fixtures()["responses"][operation][str(status)]
