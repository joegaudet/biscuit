"""packages/server/openapi.json: the source of truth for the routes and the shapes."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[3]
PATH = ROOT / "packages" / "server" / "openapi.json"
FIXTURES = Path(__file__).parent / "fixtures" / "responses.json"
RUBY_FIXTURES = ROOT / "ruby" / "biscuit-ts-rails" / "spec" / "fixtures" / "responses.json"
METHODS = ("get", "post", "put", "patch", "delete")


@dataclass(frozen=True)
class Route:
    id: str
    method: str
    path: str
    spec: dict[str, Any]

    @property
    def pattern(self) -> re.Pattern[str]:
        """The path template as a pattern: ``{name}`` is one encoded path part."""
        parts = re.split(r"\{\w+\}", self.path)
        return re.compile("[^/?]+".join(re.escape(part) for part in parts))

    @property
    def query_names(self) -> list[str]:
        return [p["name"] for p in self.spec.get("parameters", []) if p["in"] == "query"]

    @property
    def request_schema(self) -> dict[str, Any] | None:
        content = self.spec.get("requestBody", {}).get("content", {})
        found: dict[str, Any] | None = content.get("application/json", {}).get("schema")
        return found

    @property
    def statuses(self) -> list[str]:
        return [status for status in self.spec["responses"] if status != "default"]

    def response_schema(self, status: str | int) -> dict[str, Any] | None:
        content = self.spec["responses"][str(status)].get("content", {})
        found: dict[str, Any] | None = content.get("application/json", {}).get("schema")
        return found


@cache
def document() -> dict[str, Any]:
    found: dict[str, Any] = json.loads(PATH.read_text())
    return found


@cache
def fixtures() -> dict[str, Any]:
    found: dict[str, Any] = json.loads(FIXTURES.read_text())
    return found


@cache
def routes() -> list[Route]:
    return [
        Route(spec["operationId"], method.upper(), path, spec)
        for path, item in document()["paths"].items()
        for method, spec in item.items()
        if method in METHODS
    ]


def route(operation_id: str) -> Route:
    return next(found for found in routes() if found.id == operation_id)


def match(method: str, path: str) -> Route | None:
    """The route of a request, or ``None``."""
    return next(
        (r for r in routes() if r.method == method.upper() and r.pattern.fullmatch(path)), None
    )


def schema(name: str) -> dict[str, Any]:
    found: dict[str, Any] = document()["components"]["schemas"][name]
    return found


def inline(node: Any) -> Any:
    """The schema with each ``$ref`` replaced by its target."""
    if isinstance(node, list):
        return [inline(item) for item in node]
    if isinstance(node, dict):
        if "$ref" in node:
            return inline(schema(node["$ref"].removeprefix("#/components/schemas/")))
        return {key: inline(value) for key, value in node.items()}
    return node


def issues(found: dict[str, Any], value: Any) -> list[str]:
    """The issues of a value against a schema of the document."""
    validator = Draft202012Validator(inline(found))
    return [f"{error.json_path}: {error.message}" for error in validator.iter_errors(value)]
