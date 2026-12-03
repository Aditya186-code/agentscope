"""Tracing for the official ``openai`` client (duck-typed; the package is optional)."""

from __future__ import annotations

import functools
import inspect
from typing import Any, Optional, TypeVar

from .anthropic_wrapper import _get, _params
from .client import AgentScope, get_default_scope

T = TypeVar("T")
_MARKER = "_agentscope_wrapped"


def wrap_openai(client: T, scope: Optional[AgentScope] = None) -> T:
    """Record ``chat.completions.create`` and ``responses.create`` calls as ``llm`` spans.

    Works for ``OpenAI`` and ``AsyncOpenAI``; patches the instance in place and returns
    it. Cached prompt tokens are reported as cache reads (OpenAI counts them inside
    prompt tokens). Streaming calls (``stream=True``) pass through untraced.
    """
    try:
        chat = getattr(client, "chat", None)
        _patch(getattr(chat, "completions", None), "openai.chat.completions.create", scope)
        _patch(getattr(client, "responses", None), "openai.responses.create", scope)
    except Exception as e:  # never break the user's client
        s = scope or get_default_scope()
        if s is not None:
            s._warn("internal", f"wrap_openai failed: {e}")
    return client


def openai_usage(usage: Any) -> dict:
    prompt = _get(usage, "prompt_tokens")
    if prompt is None:
        prompt = _get(usage, "input_tokens") or 0
    details = _get(usage, "prompt_tokens_details") or _get(usage, "input_tokens_details")
    cached = _get(details, "cached_tokens") or 0
    completion = _get(usage, "completion_tokens")
    if completion is None:
        completion = _get(usage, "output_tokens") or 0
    return {
        "promptTokens": max(0, prompt - cached),
        "completionTokens": completion,
        "cacheReadTokens": cached,
        "cacheWriteTokens": 0,
    }


def _patch(resource: Any, name: str, scope: Optional[AgentScope]) -> None:
    if resource is None or getattr(resource, _MARKER, False):
        return
    create = getattr(resource, "create", None)
    if not callable(create):
        return

    @functools.wraps(create)
    def traced_create(*args: Any, **kwargs: Any) -> Any:
        s = scope or get_default_scope()
        if s is None or kwargs.get("stream"):
            return create(*args, **kwargs)
        model = kwargs.get("model") if isinstance(kwargs.get("model"), str) else None
        span = s.start_span(name, type="llm", provider="openai", model=model, input=_params(kwargs))
        try:
            result = create(*args, **kwargs)
        except BaseException as e:
            span.end(error=e)
            raise
        if inspect.isawaitable(result):
            return _finish_async(result, span, model)
        _record(span, result, model)
        return result

    setattr(resource, "create", traced_create)
    setattr(resource, _MARKER, True)


async def _finish_async(awaitable: Any, span: Any, model: Optional[str]) -> Any:
    try:
        result = await awaitable
    except BaseException as e:
        span.end(error=e)
        raise
    _record(span, result, model)
    return result


def _record(span: Any, res: Any, model: Optional[str]) -> None:
    try:
        span.set(model=_get(res, "model") or model, usage=openai_usage(_get(res, "usage")))
        choices = _get(res, "choices")
        if choices:
            first = choices[0]
            output = {
                "message": _dump(_get(first, "message")),
                "finish_reason": _get(first, "finish_reason"),
            }
        else:
            output = {"output": _dump(_get(res, "output")), "status": _get(res, "status")}
            if _get(_get(res, "incomplete_details"), "reason") == "max_output_tokens":
                output["finish_reason"] = "length"
        span.end(output=output)
    except Exception:
        span.end()


def _dump(v: Any) -> Any:
    """pydantic models (the openai SDK's types) → plain data."""
    if hasattr(v, "model_dump"):
        try:
            return v.model_dump()
        except Exception:
            pass
    if isinstance(v, list):
        return [_dump(x) for x in v]
    return v
