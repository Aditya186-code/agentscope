# AgentScope Python SDK

Tracing for AI agents. Python 3.9+, no runtime dependencies. Same behaviour as the TypeScript SDK (`packages/sdk-ts`): it never raises into your code and never blocks it. Problems are logged once and the data is dropped.

## Install

```bash
pip install ./sdk-python                 # from this repo
pip install "./sdk-python[anthropic]"    # also installs the anthropic client
```

## Quickstart

```python
from agentscope import AgentScope, redact_keys

scope = AgentScope(redact=redact_keys())  # reads AGENTSCOPE_API_KEY / AGENTSCOPE_ENDPOINT

@scope.span(type="tool")
def lookup_order(order_id): return {"status": "shipped"}

@scope.trace(name="support-agent", user_id="u_42")
def agent(question):
    return lookup_order("4471")["status"]

agent("Where is order 4471?")
```

Events are sent from a background thread. They are flushed when the process exits; call `scope.flush()` before a serverless handler returns. `examples/quickstart.py` is a runnable version:

```bash
AGENTSCOPE_API_KEY=as_live_... PYTHONPATH=src python3 examples/quickstart.py
```

## Client

`AgentScope(api_key=None, endpoint=None, sample_rate=1.0, redact=None, flush_interval=1.0, max_batch=100, max_queue=10_000, enabled=True, debug=True, timeout=10.0)`

- No API key (argument or `AGENTSCOPE_API_KEY`) means no tracing. Your code still runs, and one warning is logged.
- `endpoint` defaults to `AGENTSCOPE_ENDPOINT`, then `http://localhost:4000`. Events are POSTed to `<endpoint>/v1/ingest`.
- Sending: up to `max_batch` events per request (server maximum is 500), at least every `flush_interval` seconds. A failed request is retried once after 0.5 s; if it fails again, the batch is dropped. A 400 or 401 response is not retried. When the queue is full, the oldest events are dropped. `scope.dropped` counts events lost to a full queue or failed delivery.
- `scope.flush(timeout=None) -> bool` blocks until everything queued has been sent. `shutdown()` does the same.
- The first client you create is the default one (`get_default_scope()`).

## Decorator and context manager

`scope.trace(...)` always starts a new trace (default `type="agent"`). `scope.span(...)` creates a child of the current span, or a new trace if no span is active (default `type="custom"`). Both can be used in these forms:

```python
@scope.trace                       # name = function's qualified name
@scope.trace("name", type="agent", tags=[...], attributes={...}, user_id=..., session_id=...)
with scope.span("search", type="retrieval", input={"q": q}) as s:
    s.set(output=docs)
async with scope.span("step") as s: ...
```

- Both sync and `async def` functions can be decorated. Parent and child spans are tracked with `contextvars`, so `asyncio.gather` and threads that copy the context get the correct parent.
- A decorated function's arguments become the span `input`, without `self` or `cls`. Pass `input=...` to record something else. Its return value becomes the `output`.
- `s.set(output=..., model=..., usage={...})` overrides the output and records the model and token usage. `usage` keys: `promptTokens`, `completionTokens`, `cacheReadTokens`, `cacheWriteTokens` (snake_case keys are also accepted). Inside a decorated function, use `scope.current_span().set(...)`.
- Exceptions: the span gets `status: "error"` and `errorMessage = "Type: message"` plus up to 6 stack frames (innermost first). The exception is then re-raised unchanged.
- `scope.start_span(name, ...)` returns a handle that you end yourself with `handle.end(output=...)` or `handle.end(error=e)`. It does not become the current span.
- Inputs and outputs are copied to plain JSON when they are recorded. Dataclasses, pydantic models, sets, datetimes and similar types are converted. Circular references become `"[Circular]"`, and anything else becomes its `repr`.

## Agents calling agents (A2A, HTTP)

Pass the trace along and both agents show up as one trace (W3C `traceparent`, compatible with the TypeScript SDK and OpenTelemetry):

```python
# caller
with scope.span("ask billing agent", type="tool"):
    message = {"role": "user", "parts": [{"kind": "text", "text": text}], "metadata": scope.inject({})}
    send(message)  # or requests.post(url, headers=scope.inject({}))

# callee
with scope.trace("billing-agent", parent=message["metadata"]):  # or request.headers
    ...
```

`parent` takes the string or any mapping with a `traceparent` key. Both agents must send to the same project; the caller's sampling decision wins.

## Anthropic

```python
from anthropic import Anthropic
from agentscope import wrap_anthropic

client = wrap_anthropic(Anthropic(), scope)   # AsyncAnthropic works too
```

`messages.create` and `beta.messages.create` calls become `llm` spans named `anthropic.messages.create`. Each span records:

- `input`: the full request, needed for replay. The transport options `extra_headers`, `extra_query`, `extra_body` and `timeout` are left out.
- `model` and token usage. `input_tokens` maps to `promptTokens`, `output_tokens` to `completionTokens`, `cache_read_input_tokens` to `cacheReadTokens`, and `cache_creation_input_tokens` to `cacheWriteTokens`.
- `output`: `{content, stop_reason}`.

Calls with `stream=True` and `messages.stream()` are not traced. The client is patched in place and returned. Wrapping the same client twice has no effect.

## Redaction

`redact(value, info)` runs on every input and output before it is queued. `info` is `{"field", "name", "type"}`; a function that takes only `value` also works. If the redactor raises, the value is sent as `"[redaction failed]"`.

`redact_keys(keys=(), *, patterns=(), replacement="[redacted]", defaults=True)` masks values whose key, lower-cased with `_` and `-` removed, starts or ends with one of the listed keys. The default keys are `password`, `passwd`, `secret`, `token` (as a suffix only), `apikey`, `authorization`, `cookie`, `ssn`, `creditcard` and `cardnumber`. For example, `access_token`, `x-api-key` and `client_secret` are masked, but `max_tokens` is not. `patterns` are regexes; every match inside a string is replaced.

## Sampling

`sample_rate` (0 to 1) is decided once per trace, when its root span starts. Child spans follow that decision, so a trace is either recorded completely or not at all. Code in unsampled traces still runs normally.

## Tests

```bash
cd sdk-python && python3 -m unittest discover -s tests -v
```

## OpenAI

```python
from openai import OpenAI
from agentscope import wrap_openai
client = wrap_openai(OpenAI(), scope)   # AsyncOpenAI works too
```

`chat.completions.create` and `responses.create` become `llm` spans; cached prompt tokens are recorded as cache reads.

## MCP

```python
from agentscope import wrap_mcp_session
session = wrap_mcp_session(session)   # an mcp.ClientSession
await session.call_tool("search", {"q": "refund policy"})
```

Every `call_tool` becomes a `tool` span (arguments → input, result → output, `mcp.server` attribute). Results with `isError` mark the span failed and are returned unchanged.
