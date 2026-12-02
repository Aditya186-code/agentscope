"""Tracing for the official ``anthropic`` client (duck-typed; the package is optional)."""

from __future__ import annotations

import functools
import inspect
from typing import Any, Optional, TypeVar

from .client import AgentScope, get_default_scope

T = TypeVar("T")

SPAN_NAME = "anthropic.messages.create"
# Transport options of the Python client, not API params: never recorded (they can
# carry auth headers, and replay sends the recorded input back to the API as-is).
_TRANSPORT_KWARGS = ("extra_headers", "extra_query", "extra_body", "timeout")
_MARKER = "_agentscope_wrapped"


def wrap_anthropic(client: T, scope: Optional[AgentScope] = None) -> T:
    """Record every ``messages.create`` (and ``beta.messages.create``) call as an ``llm`` span.

    Works for ``Anthropic`` and ``AsyncAnthropic``. Patches the client instance in
    place and returns it. The span input is the full request (needed for replay);
    the output is ``{content, stop_reason}``. Streaming calls (``stream=True``) pass
    through untraced. Wrapping the same client twice is a no-op.
    """
    try:
        _patch(getattr(client, "messages", None), scope)
        beta = getattr(client, "beta", None)
        if beta is not None:
            _patch(getattr(beta, "messages", None), scope)
    except Exception as e:  # never break the user's client
        s = scope or get_default_scope()
        if s is not None:
            s._warn("internal", f"wrap_anthropic failed: {e}")
    return client


def _patch(messages: Any, scope: Optional[AgentScope]) -> None:
    if messages is None or getattr(messages, _MARKER, False):
        return
    create = getattr(messages, "create", None)
    if not callable(create):
        return

    @functools.wraps(create)
    def traced_create(*args: Any, **kwargs: Any) -> Any:
        s = scope or get_default_scope()
        if s is None or kwargs.get("stream"):
            return create(*args, **kwargs)
        model = kwargs.get("model") if isinstance(kwargs.get("model"), str) else None
        span = s.start_span(
            SPAN_NAME, type="llm", provider="anthropic", model=model, input=_params(kwargs)
        )
        try:
            result = create(*args, **kwargs)
        except BaseException as e:
            span.end(error=e)
            raise
        if inspect.isawaitable(result):
            return _finish_async(result, span, model)
        _record(span, result, model)
        return result

    setattr(messages, "create", traced_create)
    setattr(messages, _MARKER, True)


async def _finish_async(awaitable: Any, span: Any, model: Optional[str]) -> Any:
    try:
        result = await awaitable
    except BaseException as e:
        span.end(error=e)
        raise
    _record(span, result, model)
    return result


def _record(span: Any, msg: Any, model: Optional[str]) -> None:
    try:
        usage = _get(msg, "usage")
        span.set(
            model=_get(msg, "model") or model,
            usage={
                "promptTokens": _get(usage, "input_tokens") or 0,
                "completionTokens": _get(usage, "output_tokens") or 0,
                "cacheReadTokens": _get(usage, "cache_read_input_tokens") or 0,
                "cacheWriteTokens": _get(usage, "cache_creation_input_tokens") or 0,
            },
        )
        span.end(output={"content": _get(msg, "content"), "stop_reason": _get(msg, "stop_reason")})
    except Exception:
        span.end()


def _params(kwargs: dict) -> dict:
    return {
        k: v
        for k, v in kwargs.items()
        if k not in _TRANSPORT_KWARGS and type(v).__name__ not in ("NotGiven", "Omit")
    }


def _get(obj: Any, key: str) -> Any:
    if obj is None:
        return None
    if isinstance(obj, dict):
        return obj.get(key)
    return getattr(obj, key, None)
