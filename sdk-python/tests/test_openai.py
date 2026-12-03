import asyncio
import unittest
from types import SimpleNamespace

from _support import check_event, collect

from agentscope import AgentScope, wrap_openai


class Msg:
    def model_dump(self):
        return {"role": "assistant", "content": "hi"}


def chat_response():
    return SimpleNamespace(
        model="gpt-5-2025-08-07",
        choices=[SimpleNamespace(message=Msg(), finish_reason="length")],
        usage=SimpleNamespace(
            prompt_tokens=120, completion_tokens=30,
            prompt_tokens_details=SimpleNamespace(cached_tokens=100),
        ),
    )


class Completions:
    def __init__(self):
        self.calls = []

    def create(self, **kwargs):
        self.calls.append(kwargs)
        if kwargs.get("model") == "bad":
            raise PermissionError("invalid key")
        return chat_response()


class AsyncResponses:
    async def create(self, **kwargs):
        await asyncio.sleep(0)
        return SimpleNamespace(
            model="gpt-4.1", output=[], status="incomplete",
            incomplete_details=SimpleNamespace(reason="max_output_tokens"),
            usage={"input_tokens": 50, "output_tokens": 5},
        )


class FakeOpenAI:
    def __init__(self):
        self.chat = SimpleNamespace(completions=Completions())
        self.responses = AsyncResponses()


def make():
    scope = AgentScope(api_key="as_live_test", endpoint="http://127.0.0.1:9", debug=False)
    return scope, collect(scope)


class WrapOpenAITest(unittest.TestCase):
    def ends(self, events):
        for e in events:
            check_event(e)
        starts = {e["span"]["id"]: e["span"] for e in events if e["type"] == "span-start"}
        return [(starts.get(e["span"]["id"]), e["span"]) for e in events if e["type"] == "span-end"]

    def test_chat_sync_splits_cached_tokens(self):
        scope, events = make()
        client = wrap_openai(FakeOpenAI(), scope)
        client.chat.completions.create(model="gpt-5", messages=[{"role": "user", "content": "x"}])
        [(start, end)] = self.ends(events)
        self.assertEqual(start["name"], "openai.chat.completions.create")
        self.assertEqual(start["provider"], "openai")
        self.assertEqual(end["model"], "gpt-5-2025-08-07")
        self.assertEqual(end["usage"], {"promptTokens": 20, "completionTokens": 30,
                                        "cacheReadTokens": 100, "cacheWriteTokens": 0})
        self.assertEqual(end["output"]["finish_reason"], "length")
        self.assertEqual(end["output"]["message"]["content"], "hi")

    def test_responses_async_and_errors(self):
        scope, events = make()
        client = wrap_openai(FakeOpenAI(), scope)
        asyncio.run(client.responses.create(model="gpt-4.1", input="x"))
        with self.assertRaises(PermissionError):
            client.chat.completions.create(model="bad")
        (_, ok), (_, bad) = self.ends(events)
        self.assertEqual(ok["usage"]["promptTokens"], 50)
        self.assertEqual(ok["output"]["finish_reason"], "length")
        self.assertEqual(bad["status"], "error")

    def test_idempotent_and_stream_passthrough(self):
        scope, events = make()
        fake = FakeOpenAI()
        client = wrap_openai(wrap_openai(fake, scope), scope)
        client.chat.completions.create(model="gpt-5", stream=True)
        self.assertEqual(events, [])


if __name__ == "__main__":
    unittest.main()
