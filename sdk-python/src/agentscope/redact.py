"""Ready-made redactor, equivalent to the TS SDK's ``redactKeys``."""

from __future__ import annotations

import re
from typing import Any, Callable, Iterable, Optional, Pattern, Union

DEFAULT_KEYS = (
    "password",
    "passwd",
    "secret",
    "token",
    "apikey",
    "authorization",
    "cookie",
    "ssn",
    "creditcard",
    "cardnumber",
)


def _norm(k: str) -> str:
    return k.lower().replace("_", "").replace("-", "")


def redact_keys(
    keys: Iterable[str] = (),
    *,
    patterns: Iterable[Union[str, Pattern[str]]] = (),
    replacement: str = "[redacted]",
    defaults: bool = True,
) -> Callable[..., Any]:
    """Mask values under keys that start or end with any of ``keys``.

    Matching is case-insensitive and ignores ``_`` and ``-``, at any depth (also
    inside lists). ``access_token``, ``x-api-key`` and ``client_secret`` are masked;
    ``max_tokens`` is not. ``patterns`` (regexes) are replaced inside every string.

        AgentScope(redact=redact_keys(["email"], patterns=[r"\\b\\d{16}\\b"]))
    """
    needles = [_norm(k) for k in (list(DEFAULT_KEYS) if defaults else []) + list(keys)]
    regexes = [re.compile(p) if isinstance(p, str) else p for p in patterns]

    def matches(key: str) -> bool:
        nk = _norm(key)
        # "token" only as a suffix, so `tokens`/`token_count` (usage numbers) stay visible.
        return any(nk.endswith(n) or (n != "token" and nk.startswith(n)) for n in needles)

    def walk(v: Any) -> Any:
        if isinstance(v, str):
            for rx in regexes:
                v = rx.sub(replacement, v)
            return v
        if isinstance(v, list):
            return [walk(x) for x in v]
        if isinstance(v, dict):
            return {k: replacement if matches(str(k)) else walk(x) for k, x in v.items()}
        return v

    def redactor(value: Any, info: Optional[dict] = None) -> Any:
        return walk(value)

    return redactor
