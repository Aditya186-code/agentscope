"""AgentScope client: spans, context propagation, sampling, batching transport.

Rules (same as the TS SDK): never throw into user code, never block it. Internal
problems are caught, logged once per kind, and the data is dropped.
"""

from __future__ import annotations

import atexit
import collections
import contextvars
import datetime as _dt
import functools
import inspect
import json
import logging
import os
import random as _random
import re
import secrets
import threading
import time
import traceback
import urllib.error
import urllib.request
from typing import Any, Callable, Dict, List, Optional, Tuple

from ._json import to_json_safe

__all__ = ["AgentScope", "SpanHandle", "describe_error", "get_default_scope"]

logger = logging.getLogger("agentscope")

SPAN_TYPES = ("agent", "llm", "tool", "retrieval", "custom")
MAX_BATCH = 500  # server limit
_UNSET: Any = object()
_PKG_DIR = os.path.dirname(os.path.abspath(__file__))

_default_scope: Optional["AgentScope"] = None


def get_default_scope() -> Optional["AgentScope"]:
    """The first AgentScope created (used by ``wrap_anthropic`` when no scope is given)."""
    return _default_scope


class _Ctx:
    __slots__ = ("trace_id", "span_id", "session_id", "user_id", "sampled", "handle")

    def __init__(self, trace_id, span_id, session_id, user_id, sampled):
        self.trace_id = trace_id
        self.span_id = span_id
        self.session_id = session_id
        self.user_id = user_id
        self.sampled = sampled
        self.handle: Optional[SpanHandle] = None


class SpanHandle:
    """A running span. ``set()`` records values sent with its end event."""

    def __init__(self, scope: "AgentScope", ctx: _Ctx, name: str, type: str):
        self._scope = scope
        self._ctx = ctx
        self._name = name
        self._type = type
        self._output: Any = _UNSET
        self._model: Optional[str] = None
        self._usage: Optional[Dict[str, int]] = None
        self._ended = False

    @property
    def id(self) -> str:
        return self._ctx.span_id

    @property
    def trace_id(self) -> str:
        return self._ctx.trace_id

    @property
    def sampled(self) -> bool:
        return self._ctx.sampled

    def set(self, output: Any = _UNSET, model: Optional[str] = None, usage: Any = None) -> None:
        """Record ``output`` (wins over the return value), ``model`` and ``usage``.

        ``usage`` is a dict with ``promptTokens``/``completionTokens``/``cacheReadTokens``/
        ``cacheWriteTokens`` (snake_case ``prompt_tokens`` etc. also accepted).
        """
        try:
            if output is not _UNSET:
                self._output = output
            if model is not None:
                self._model = str(model)
            if usage is not None:
                self._usage = _normalize_usage(usage)
        except Exception as e:  # never throw into user code
            self._scope._warn("internal", f"internal error: {e}")

    def end(self, output: Any = _UNSET, error: Any = _UNSET) -> None:
        """End the span (idempotent). Used by ``start_span``; context managers call it for you."""
        if self._ended:
            return
        self._ended = True
        if not (self._ctx.sampled and self._scope.enabled):
            return
        scope = self._scope

        def build():
            out = self._output if self._output is not _UNSET else output
            span: Dict[str, Any] = {
                "id": self._ctx.span_id,
                "traceId": self._ctx.trace_id,
                "endTime": _now(),
                "status": "ok" if error is _UNSET else "error",
            }
            if out is not _UNSET:
                cleaned = scope._clean(out, "output", self._name, self._type)
                if cleaned is not None:
                    span["output"] = cleaned
            if error is not _UNSET:
                span["errorMessage"] = describe_error(error)
            if self._model:
                span["model"] = self._model[:128]
            if self._usage is not None:
                span["usage"] = self._usage
            scope._enqueue({"type": "span-end", "span": span})

        scope._safely(build)


class _SpanSpec:
    """What ``scope.trace()`` / ``scope.span()`` return: usable as a decorator,
    a ``with`` block, or an ``async with`` block."""

    def __init__(self, scope: "AgentScope", name: Optional[str], new_trace: bool, opts: dict):
        self._scope = scope
        self._name = name
        self._new_trace = new_trace
        self._opts = opts
        self._stack: List[tuple] = []  # (handle, contextvar token) per active `with`

    # --- context manager -------------------------------------------------
    def __enter__(self) -> SpanHandle:
        handle = self._scope._start(self._name or "span", self._new_trace, self._opts)
        token = self._scope._var.set(handle._ctx)
        self._stack.append((handle, token))
        return handle

    def __exit__(self, exc_type, exc, tb) -> bool:
        handle, token = self._stack.pop()
        try:
            self._scope._var.reset(token)
        except Exception:
            pass
        handle.end(error=exc if exc is not None else _UNSET)
        return False  # user errors always propagate unchanged

    async def __aenter__(self) -> SpanHandle:
        return self.__enter__()

    async def __aexit__(self, exc_type, exc, tb) -> bool:
        return self.__exit__(exc_type, exc, tb)

    # --- decorator -------------------------------------------------------
    def __call__(self, fn: Callable) -> Callable:
        scope, new_trace, base = self._scope, self._new_trace, self._opts
        name = self._name or getattr(fn, "__qualname__", None) or getattr(fn, "__name__", "fn")
        capture = "input" not in base

        def opts_for(args, kwargs) -> dict:
            if not capture:
                return base
            return {**base, "input": _bound_args(fn, args, kwargs)}

        if inspect.iscoroutinefunction(fn):

            @functools.wraps(fn)
            async def async_wrapper(*args, **kwargs):
                handle = scope._start(name, new_trace, opts_for(args, kwargs))
                token = scope._var.set(handle._ctx)
                try:
                    out = await fn(*args, **kwargs)
                except BaseException as e:
                    handle.end(error=e)
                    raise
                finally:
                    _reset(scope._var, token)
                handle.end(output=out)
                return out

            return async_wrapper

        @functools.wraps(fn)
        def wrapper(*args, **kwargs):
            handle = scope._start(name, new_trace, opts_for(args, kwargs))
            token = scope._var.set(handle._ctx)
            try:
                out = fn(*args, **kwargs)
            except BaseException as e:
                handle.end(error=e)
                raise
            finally:
                _reset(scope._var, token)
            handle.end(output=out)
            return out

        return wrapper


class AgentScope:
    """Records traces of your agent and sends them to AgentScope in the background.

    Without an API key (``api_key`` or ``AGENTSCOPE_API_KEY``) the client is a no-op:
    your code still runs, nothing is sent.
    """

    def __init__(
        self,
        api_key: Optional[str] = None,
        endpoint: Optional[str] = None,
        sample_rate: float = 1.0,
        redact: Optional[Callable[..., Any]] = None,
        flush_interval: float = 1.0,
        max_batch: int = 100,
        max_queue: int = 10_000,
        enabled: bool = True,
        debug: bool = True,
        timeout: float = 10.0,
        random: Optional[Callable[[], float]] = None,
    ):
        global _default_scope
        self.api_key = api_key if api_key is not None else os.environ.get("AGENTSCOPE_API_KEY")
        self.endpoint = (
            endpoint or os.environ.get("AGENTSCOPE_ENDPOINT") or "http://localhost:4000"
        ).rstrip("/")
        self.sample_rate = min(1.0, max(0.0, float(sample_rate)))
        self.flush_interval = max(0.01, float(flush_interval))
        self.max_batch = max(1, min(int(max_batch), MAX_BATCH))
        self.max_queue = max(1, int(max_queue))
        self.debug = debug
        self.timeout = timeout
        self.retry_delay = 0.5
        self._random = random or _random.random
        self._redact = redact
        self._redact_arity = _arity(redact) if redact else 0
        self.enabled = bool(enabled) and bool(self.api_key)
        #: Events lost because the queue was full or delivery failed.
        self.dropped = 0

        self._var: contextvars.ContextVar[Optional[_Ctx]] = contextvars.ContextVar(
            f"agentscope_{id(self)}", default=None
        )
        self._warned: set = set()
        self._init_transport()

        if enabled and not self.api_key:
            self._warn("no-key", "no API key; tracing is disabled")
        if _default_scope is None:
            _default_scope = self
        if self.enabled:
            atexit.register(self._atexit)
            if hasattr(os, "register_at_fork"):
                os.register_at_fork(after_in_child=self._init_transport)

    # ------------------------------------------------------------------ API
    def trace(self, name: Any = None, *, type: str = "agent", **opts: Any) -> Any:
        """Start a new trace (root span), always, even inside another span.

        Use as ``@scope.trace``, ``@scope.trace("name", ...)``, ``with scope.trace(...)``
        or ``async with scope.trace(...)``. Options: ``input``, ``model``, ``provider``,
        ``tags``, ``attributes``, ``user_id``, ``session_id``, and ``parent`` (a W3C
        traceparent, or headers / A2A metadata carrying one) to continue a remote trace.
        """
        if callable(name):
            return _SpanSpec(self, None, True, {"type": type, **opts})(name)
        return _SpanSpec(self, name, True, {"type": type, **opts})

    def span(self, name: Any = None, *, type: str = "custom", **opts: Any) -> Any:
        """A span under the current one (or a new trace if there is none).

        Same forms and options as ``trace()``. The decorator records the function's
        arguments as input (unless ``input=`` is given) and its return value as output.
        """
        if callable(name):
            return _SpanSpec(self, None, False, {"type": type, **opts})(name)
        return _SpanSpec(self, name, False, {"type": type, **opts})

    def start_span(self, name: str, *, type: str = "custom", **opts: Any) -> SpanHandle:
        """Low level: start a child of the current span without making it current.
        Call ``handle.end(output=...)`` or ``handle.end(error=...)`` when done."""
        return self._start(name, False, {"type": type, **opts})

    def current_span(self) -> Optional[SpanHandle]:
        """The span running in this context, e.g. to ``set(usage=...)`` from a decorated function."""
        ctx = self._var.get()
        return ctx.handle if ctx else None

    def traceparent(self) -> Optional[str]:
        """The current span as a W3C ``traceparent`` (None outside a span)."""
        ctx = self._var.get()
        if ctx is None or not (_TRACEPARENT.match(f"00-{ctx.trace_id}-{ctx.span_id}-01")):
            return None
        return f"00-{ctx.trace_id}-{ctx.span_id}-{'01' if ctx.sampled else '00'}"

    def inject(self, carrier: Any) -> Any:
        """Add ``traceparent`` for the current span to HTTP headers or A2A message metadata
        (any mutable mapping), so the agent you call can continue this trace with
        ``scope.trace(name, parent=...)``. Returns the carrier. Never raises."""
        tp = self.traceparent()
        if tp:
            try:
                carrier["traceparent"] = tp
            except Exception as e:
                self._warn("inject", f"could not inject traceparent: {e}")
        return carrier

    def flush(self, timeout: Optional[float] = None) -> bool:
        """Send everything queued; blocks until done or ``timeout`` seconds pass.
        Returns True if the queue was fully processed."""
        if not self.enabled:
            return True
        try:
            with self._lock:
                if not self._queue and not self._sending:
                    return True
                waiter = threading.Event()
                self._waiters.append(waiter)
            self._ensure_thread()
            self._wake.set()
            return waiter.wait(timeout)
        except Exception as e:
            self._warn("internal", f"internal error: {e}")
            return False

    def shutdown(self, timeout: Optional[float] = None) -> bool:
        """Flush remaining events. The client keeps working afterwards."""
        return self.flush(timeout)

    # ------------------------------------------------------------- spans
    def _start(self, name: str, new_trace: bool, opts: dict) -> SpanHandle:
        try:
            return self._start_inner(name, new_trace, opts)
        except Exception as e:
            self._warn("internal", f"internal error: {e}")
            ctx = _Ctx(_new_trace_id(), _new_id(), None, None, False)
            handle = SpanHandle(self, ctx, name, "custom")
            ctx.handle = handle
            return handle

    def _start_inner(self, name: str, new_trace: bool, opts: dict) -> SpanHandle:
        parent = None if new_trace else self._var.get()
        span_type = opts.get("type") or "custom"
        if span_type not in SPAN_TYPES:
            span_type = "custom"
        name = str(name)[:256] or "span"
        session_id = opts.get("session_id") or (parent.session_id if parent else None)
        user_id = opts.get("user_id") or (parent.user_id if parent else None)
        if parent is not None:
            sampled = parent.sampled  # children follow their trace's decision
        else:
            sampled = self.sample_rate >= 1 or self._random() < self.sample_rate
        # A remote parent (another agent/process, via ``parent=``) continues its trace.
        remote = parse_traceparent(opts.get("parent")) if new_trace and opts.get("parent") else None
        if remote:
            sampled = remote[2]
        trace_id = parent.trace_id if parent else (remote[0] if remote else _new_trace_id())
        parent_id = parent.span_id if parent else (remote[1] if remote else None)
        ctx = _Ctx(trace_id, _new_id(), session_id, user_id, sampled)
        handle = SpanHandle(self, ctx, name, span_type)
        ctx.handle = handle
        if opts.get("model"):
            handle._model = str(opts["model"])
        if not (sampled and self.enabled):
            return handle

        span: Dict[str, Any] = {
            "id": ctx.span_id,
            "traceId": ctx.trace_id,
            "parentId": parent_id,
            "name": name,
            "type": span_type,
            "startTime": _now(),
        }
        if "input" in opts:
            cleaned = self._clean(opts["input"], "input", name, span_type)
            if cleaned is not None:
                span["input"] = cleaned
        if opts.get("model"):
            span["model"] = str(opts["model"])[:128]
        if opts.get("provider"):
            span["provider"] = str(opts["provider"])[:64]
        if session_id:
            span["sessionId"] = str(session_id)[:256]
        if user_id:
            span["userId"] = str(user_id)[:256]
        if opts.get("tags"):
            span["tags"] = [str(t)[:64] for t in list(opts["tags"])[:50]]
        if opts.get("attributes"):
            span["attributes"] = {str(k): str(v) for k, v in dict(opts["attributes"]).items()}
        self._enqueue({"type": "span-start", "span": span})
        return handle

    def _clean(self, value: Any, field: str, name: str, span_type: str) -> Any:
        """JSON-safe copy, then the user's redactor. Never raises."""
        safe = to_json_safe(value)
        if self._redact is None or safe is None:
            return safe
        try:
            if self._redact_arity == 1:
                out = self._redact(safe)
            else:
                out = self._redact(safe, {"field": field, "name": name, "type": span_type})
            return to_json_safe(out)
        except Exception as e:
            self._warn("redact", f"redact() raised ({e}); value replaced")
            return "[redaction failed]"

    # --------------------------------------------------------- transport
    def _init_transport(self) -> None:
        self._lock = threading.Lock()
        self._queue: collections.deque = collections.deque()
        self._wake = threading.Event()
        self._waiters: List[threading.Event] = []
        self._sending = False
        self._thread: Optional[threading.Thread] = None

    def _enqueue(self, event: dict) -> None:
        if not self.enabled:
            return
        with self._lock:
            if len(self._queue) >= self.max_queue:
                self._queue.popleft()
                self.dropped += 1
                full = True
            else:
                full = False
            self._queue.append(event)
            batch_ready = len(self._queue) >= self.max_batch
        if full:
            self._warn("queue-full", f"queue full ({self.max_queue}); dropping oldest events")
        self._ensure_thread()
        if batch_ready:
            self._wake.set()

    def _ensure_thread(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        with self._lock:
            if self._thread is not None and self._thread.is_alive():
                return
            t = threading.Thread(target=self._run, name="agentscope-sender", daemon=True)
            self._thread = t
        t.start()

    def _run(self) -> None:
        while True:
            try:
                self._wake.wait(self.flush_interval)
                self._wake.clear()
                self._drain()
            except Exception as e:  # keep the sender alive no matter what
                self._warn("internal", f"internal error: {e}")
                time.sleep(0.1)

    def _drain(self) -> None:
        while True:
            with self._lock:
                if not self._queue:
                    self._sending = False
                    waiters, self._waiters = self._waiters, []
                    break
                n = min(self.max_batch, len(self._queue))
                batch = [self._queue.popleft() for _ in range(n)]
                self._sending = True
            ok = self._send(batch)
            if not ok:
                time.sleep(self.retry_delay)
                ok = self._send(batch)
            if not ok:
                with self._lock:
                    self.dropped += len(batch)
                self._warn("send-failed", f"could not deliver {len(batch)} events; dropped")
        for w in waiters:
            w.set()

    def _send(self, batch: List[dict]) -> bool:
        """True if delivered or not worth retrying (400/401)."""
        try:
            body = json.dumps({"batch": batch}, separators=(",", ":")).encode("utf-8")
            req = urllib.request.Request(
                f"{self.endpoint}/v1/ingest",
                data=body,
                method="POST",
                headers={
                    "content-type": "application/json",
                    "authorization": f"Bearer {self.api_key}",
                    "user-agent": "agentscope-python/0.1.0",
                },
            )
            with urllib.request.urlopen(req, timeout=self.timeout) as res:
                return 200 <= res.status < 300
        except urllib.error.HTTPError as e:
            if e.code == 401:
                self._warn("401", "API key rejected (401)")
                return True  # retrying won't help; treat as handled
            if e.code == 400:
                detail = ""
                try:
                    detail = e.read().decode("utf-8", "replace")[:300]
                except Exception:
                    pass
                self._warn("400", f"batch rejected (400): {detail}")
                return True
            return False
        except Exception:
            return False

    def _atexit(self) -> None:
        try:
            self.flush(timeout=5.0)
        except Exception:
            pass

    # ------------------------------------------------------------ helpers
    def _safely(self, fn: Callable[[], None]) -> None:
        try:
            fn()
        except Exception as e:
            self._warn("internal", f"internal error: {e}")

    def _warn(self, key: str, msg: str) -> None:
        if not self.debug or key in self._warned:
            return
        self._warned.add(key)
        try:
            logger.warning("[agentscope] %s", msg)
        except Exception:
            pass


# ---------------------------------------------------------------- helpers


def describe_error(err: Any) -> str:
    """``"Type: message"`` plus up to 6 stack frames (innermost first, SDK frames
    skipped), capped at 4,000 chars. Mirrors the TS ``describeError``."""
    try:
        if not isinstance(err, BaseException):
            return str(err)[:4000]
        msg = str(err)
        head = f"{type(err).__name__}: {msg}" if msg else type(err).__name__
        frames = []
        for fs in reversed(traceback.extract_tb(err.__traceback__)):
            if os.path.abspath(fs.filename).startswith(_PKG_DIR):
                continue
            frames.append(f"at {fs.name} ({fs.filename}:{fs.lineno})")
            if len(frames) == 6:
                break
        return (head + "\n" + "\n".join(frames) if frames else head)[:4000]
    except Exception:
        return "[unknown error]"


def _now() -> str:
    t = _dt.datetime.now(_dt.timezone.utc)
    return t.strftime("%Y-%m-%dT%H:%M:%S.") + f"{t.microsecond // 1000:03d}Z"


def _new_id() -> str:
    """16 hex chars: a W3C span id."""
    return secrets.token_hex(8)


def _new_trace_id() -> str:
    """32 hex chars: a W3C trace id, so OpenTelemetry services can join the trace."""
    return secrets.token_hex(16)


_TRACEPARENT = re.compile(r"^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$")


def parse_traceparent(carrier: Any) -> Optional[Tuple[str, str, bool]]:
    """``(trace_id, span_id, sampled)`` from a W3C traceparent string, HTTP headers or A2A
    message metadata (any mapping with a ``traceparent`` key, any case). None if invalid."""
    try:
        value = carrier
        if carrier is not None and not isinstance(carrier, str):
            value = None
            keys = carrier.keys() if hasattr(carrier, "keys") else []
            for k in keys:
                if str(k).lower() == "traceparent":
                    value = carrier[k]
                    break
        if not isinstance(value, str):
            return None
        m = _TRACEPARENT.match(value.strip().lower())
        if not m or set(m.group(1)) == {"0"} or set(m.group(2)) == {"0"}:
            return None
        return m.group(1), m.group(2), (int(m.group(3), 16) & 1) == 1
    except Exception:
        return None


def _reset(var: contextvars.ContextVar, token: Any) -> None:
    try:
        var.reset(token)
    except Exception:
        pass


def _normalize_usage(usage: Any) -> Dict[str, int]:
    if not isinstance(usage, dict):
        usage = to_json_safe(usage)
        if not isinstance(usage, dict):
            usage = {}

    def pick(*keys: str) -> int:
        for k in keys:
            v = usage.get(k)
            if v is not None:
                try:
                    return max(0, int(v))
                except (TypeError, ValueError):
                    return 0
        return 0

    return {
        "promptTokens": pick("promptTokens", "prompt_tokens"),
        "completionTokens": pick("completionTokens", "completion_tokens"),
        "cacheReadTokens": pick("cacheReadTokens", "cache_read_tokens"),
        "cacheWriteTokens": pick("cacheWriteTokens", "cache_write_tokens"),
    }


def _bound_args(fn: Callable, args: tuple, kwargs: dict) -> Any:
    """Function arguments as a dict (``self``/``cls`` dropped) for decorator input."""
    try:
        bound = inspect.signature(fn).bind_partial(*args, **kwargs)
        out = dict(bound.arguments)
        for k in ("self", "cls"):
            out.pop(k, None)
        return out
    except Exception:
        return {"args": list(args), "kwargs": kwargs}


def _arity(fn: Callable) -> int:
    """1 if the redactor only takes the value, else 2 (value, info)."""
    try:
        params = inspect.signature(fn).parameters.values()
    except (TypeError, ValueError):
        return 2
    positional = 0
    for p in params:
        if p.kind == p.VAR_POSITIONAL:
            return 2
        if p.kind in (p.POSITIONAL_ONLY, p.POSITIONAL_OR_KEYWORD):
            positional += 1
    return 1 if positional == 1 else 2
