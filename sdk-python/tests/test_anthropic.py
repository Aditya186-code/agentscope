import asyncio
import unittest
from types import SimpleNamespace

from _support import check_event, collect

from agentscope import AgentScope, wrap_anthropic


class Block:
    """Stands in for the anthropic SDK's pydantic content blocks."""

    def __init__(self, text):
        self.text = text

    def model_dump(self):
        return {"type": "text", "text": self.text}


def message(model="claude-opus-5-5"):
    return SimpleNamespace(
        model=model,
        content=[Block("hello")],
        stop_reason="end_turn",
        usage=SimpleNamespace(
            input_tokens=10, output_tokens=5,
            cache_read_input_tokens=100, cache_creation_input_tokens=None,
        ),
    )


class Messages:
    def __init__(self, fail=False):
        self.calls = []
        self.fail = fail

    def create(self, **kwargs):
        self.calls.append(kwargs)
        if self.fail:
            raise ConnectionError("api down")
        if kwargs.get("stream"):
            return iter(["chunk"])
        return message()


class AsyncMessages(Messages):
    async def create(self, **kwargs):
        self.calls.append(kwargs)
        await asyncio.sleep(0)
        if self.fail:
            raise ConnectionError("api down")
        return message()


class FakeClient:
    def __init__(self, messages_cls=Messages, fail=False):
        self.messages = messages_cls(fail)
        self.beta = SimpleNamespace(messages=messages_cls(fail))


def make():
    scope = AgentScope(api_key="as_live_test", endpoint="http://127.0.0.1:9", debug=False)
    return scope, collect(scope)


PARAMS = {
    "model": "claude-opus-5-5",
    "max_tokens": 100,
    "system": "be nice",
    "messages": [{"role": "user", "content": "hi"}],
}


class WrapAnthropicTest(unittest.TestCase):
    def check_llm(self, events, parent_id=None):
        for e in events:
            check_event(e)
        start = next(e["span"] for e in events
                     if e["type"] == "span-start" and e["span"]["type"] == "llm")
        end = next(e["span"] for e in events
                   if e["type"] == "span-end" and e["span"]["id"] == start["id"])
        self.assertEqual(start["name"], "anthropic.messages.create")
        self.assertEqual(start["provider"], "anthropic")
        self.assertEqual(start["model"], "claude-opus-5-5")
        self.assertEqual(start["input"], PARAMS)
        self.assertEqual(start["parentId"], parent_id)
        return start, end

    def test_sync(self):
        scope, events = make()
        client = wrap_anthropic(FakeClient(), scope)
        with scope.trace("agent") as t:
            res = client.messages.create(**PARAMS, extra_headers={"x-api-key": "secret"})
        self.assertEqual(res.stop_reason, "end_turn")
        self.assertEqual(client.messages.calls[0]["extra_headers"], {"x-api-key": "secret"})
        _, end = self.check_llm(events, parent_id=t.id)
        self.assertEqual(end["status"], "ok")
        self.assertEqual(end["model"], "claude-opus-5-5")
        self.assertEqual(end["usage"], {
            "promptTokens": 10, "completionTokens": 5, "cacheReadTokens": 100, "cacheWriteTokens": 0,
        })
        self.assertEqual(end["output"], {
            "content": [{"type": "text", "text": "hello"}], "stop_reason": "end_turn",
        })

    def test_async(self):
        scope, events = make()
        client = wrap_anthropic(FakeClient(AsyncMessages), scope)

        @scope.trace("async-agent")
        async def run():
            return await client.messages.create(**PARAMS)

        res = asyncio.run(run())
        self.assertEqual(res.model, "claude-opus-5-5")
        root = next(e["span"] for e in events if e["span"].get("name") == "async-agent")
        _, end = self.check_llm(events, parent_id=root["id"])
        self.assertEqual(end["usage"]["promptTokens"], 10)
        self.assertEqual(end["output"]["stop_reason"], "end_turn")

    def test_beta_and_outside_trace(self):
        scope, events = make()
        client = wrap_anthropic(FakeClient(), scope)
        client.beta.messages.create(**PARAMS)
        self.check_llm(events, parent_id=None)  # own single-span trace

    def test_errors_recorded_and_reraised(self):
        for cls in (Messages, AsyncMessages):
            scope, events = make()
            client = wrap_anthropic(FakeClient(cls, fail=True), scope)
            with self.assertRaises(ConnectionError):
                res = client.messages.create(**PARAMS)
                if asyncio.iscoroutine(res):
                    asyncio.run(res)
            _, end = self.check_llm(events)
            self.assertEqual(end["status"], "error")
            self.assertTrue(end["errorMessage"].startswith("ConnectionError: api down"))

    def test_streaming_untraced_and_double_wrap(self):
        scope, events = make()
        client = wrap_anthropic(wrap_anthropic(FakeClient(), scope), scope)
        self.assertEqual(list(client.messages.create(**PARAMS, stream=True)), ["chunk"])
        self.assertEqual(events, [])
        client.messages.create(**PARAMS)
        self.assertEqual(len(events), 2)  # wrapped once only

    def test_default_scope_and_odd_clients(self):
        scope, events = make()
        self.assertIsNotNone(wrap_anthropic(object(), scope))  # no messages attr: untouched
        client = wrap_anthropic(FakeClient())  # falls back to the default scope
        client.messages.create(**PARAMS)
        self.assertTrue(client.messages.calls)


if __name__ == "__main__":
    unittest.main()
