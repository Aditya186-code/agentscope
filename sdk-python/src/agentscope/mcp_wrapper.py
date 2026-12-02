"""Tracing for MCP tool calls (the official ``mcp`` Python package's ``ClientSession``)."""

from __future__ import annotations

import functools
from typing import Any, Optional, TypeVar

from .client import AgentScope, get_default_scope

T = TypeVar("T")
_MARKER = "_agentscope_mcp_wrapped"


def _get(obj: Any, key: str) -> Any:
    return obj.get(key) if isinstance(obj, dict) else getattr(obj, key, None)


def _dump(v: Any) -> Any:
    dump = getattr(v, "model_dump", None)
    if callable(dump):
        try:
            return dump(mode="json", exclude_none=True)
        except Exception:
            pass
    return v


def wrap_mcp_session(session: T, scope: Optional[AgentScope] = None, server: Optional[str] = None) -> T:
    """Record every ``await session.call_tool(name, arguments)`` as a ``tool`` span.

    Attributes ``mcp.method=tools/call`` and ``mcp.server`` (from ``server=`` or the
    initialize result). Results with ``isError`` mark the span failed but are returned
    normally, as MCP does. Patches the session in place; wrapping twice is a no-op.
    """
    try:
        if getattr(session, _MARKER, False):
            return session
        original = getattr(session, "call_tool", None)
        if not callable(original):
            return session

        @functools.wraps(original)
        async def call_tool(name: str, arguments: Any = None, *args: Any, **kwargs: Any) -> Any:
            s = scope or get_default_scope()
            if s is None:
                return await original(name, arguments, *args, **kwargs)
            attrs = {"mcp.method": "tools/call"}
            srv = server or _get(_get(getattr(session, "server_info", None), "serverInfo"), "name")
            if srv:
                attrs["mcp.server"] = str(srv)
            handle = s.start_span(name or "mcp tool", type="tool", input=arguments or {}, attributes=attrs)
            try:
                result = await original(name, arguments, *args, **kwargs)
            except BaseException as e:
                handle.end(error=e)
                raise
            data = _dump(result)
            output = _get(data, "structuredContent") or _get(data, "content") or data
            if _get(data, "isError"):
                text = " ".join(str(_get(c, "text") or "") for c in (_get(data, "content") or [])).strip()
                handle.set(output=output)
                handle.end(error=RuntimeError(text or "MCP tool returned isError"))
            else:
                handle.end(output=output)
            return result

        session.call_tool = call_tool  # type: ignore[attr-defined]
        setattr(session, _MARKER, True)
    except Exception:  # never break the user's session
        pass
    return session
