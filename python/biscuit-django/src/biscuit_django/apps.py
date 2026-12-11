"""The Django app. It adds a system check of the ``BISCUIT`` setting."""

from __future__ import annotations

from typing import Any

from django.apps import AppConfig
from django.core import checks

from . import conf
from .errors import ConfigurationError


def check_settings(**_: Any) -> list[checks.CheckMessage]:
    """``manage.py check`` fails when the setting cannot make a client."""
    try:
        conf.base_url()
        if not conf.setting("auth_for"):
            conf.token()
            if not conf.setting("tenant_of"):
                raise ConfigurationError("Set `tenant_of` or `auth_for` in the BISCUIT setting.")
    except (ConfigurationError, ImportError) as error:
        return [checks.Error(str(error), id="biscuit_django.E001")]
    return []


class BiscuitConfig(AppConfig):
    name = "biscuit_django"
    verbose_name = "Biscuit"

    def ready(self) -> None:
        checks.register(check_settings)
