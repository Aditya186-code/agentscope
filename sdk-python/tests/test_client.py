import asyncio
import threading
import unittest

from _support import FakeIngest, check_event, collect

from agentscope import AgentScope, describe_error, parse_traceparent, redact_keys


def make(**kw):
    kw.setdefault("api_key", "as_live_test")
    kw.setdefault("endpoint", "http://127.0.0.1:9")
    kw.setdefault("debug", False)
    scope = AgentScope(**kw)
    return scope, collect(scope)


def starts(events):
    return {e["span"]["name"]: e["span"] for e in events if e["type"] == "span-start"}


def ends(events):
    return {e["span"]["id"]: e["span"] for e in events if e["type"] == "span-end"}


class NestingTest(unittest.TestCase):
    def test_decorator_and_context_manager_nest(self):
        scope, events = make()

        @scope.span(type="tool")
        def search(q, limit=3):
            return [q] * limit

        @scope.trace(name="agent-run", user_id="u1", session_id="s1", tags=["t"])
        def agent(question):
            with scope.span("step", type="retrieval", input={"q": question}) as s:
                s.set(output="ctx")
            return {"answer": search(question, limit=2)}

        self.assertEqual(agent("hi"), {"answer": ["hi", "hi"]})
        for e in events:
            check_event(e)
        st = starts(events)
        root, step, tool = st["agent-run"], st["step"], st[search.__qualname__]
        self.assertIsNone(root["parentId"])
        self.assertEqual(root["type"], "agent")
        self.assertEqual(root["input"], {"question": "hi"})
        self.assertEqual(root["tags"], ["t"])
        self.assertEqual(step["parentId"], root["id"])
        self.assertEqual(tool["parentId"], root["id"])
        self.assertEqual(tool["type"], "tool")
        self.assertEqual(tool["input"], {"q": "hi", "limit": 2})
        self.assertEqual({root["traceId"], step["traceId"], tool["traceId"]}, {root["traceId"]})
        # user/session inherited by children
        self.assertEqual(step["userId"], "u1")
        self.assertEqual(tool["sessionId"], "s1")
        en = ends(events)
        self.assertEqual(en[root["id"]]["output"], {"answer": ["hi", "hi"]})
        self.assertEqual(en[step["id"]]["output"], "ctx")
        self.assertEqual(en[root["id"]]["status"], "ok")

    def test_bare_decorator_and_trace_always_new(self):
        scope, events = make()

        @scope.trace
        def inner():
            return 1

        with scope.trace("outer"):
            inner()
        st = starts(events)
        self.assertIsNone(st[inner.__qualname__]["parentId"])
        self.assertNotEqual(st[inner.__qualname__]["traceId"], st["outer"]["traceId"])

    def test_span_without_parent_is_root_and_context_restored(self):
        scope, events = make()
        with scope.span("a") as a:
            self.assertIs(scope.current_span(), a)
        self.assertIsNone(scope.current_span())
        self.assertIsNone(starts(events)["a"]["parentId"])
        self.assertEqual(starts(events)["a"]["type"], "custom")

    def test_set_output_wins_and_usage(self):
        scope, events = make()

        @scope.span("llm-call", type="llm")
        def call():
            scope.current_span().set(
                output="explicit", model="claude-x", usage={"prompt_tokens": 5, "completionTokens": 2}
            )
            return "ignored"

        call()
        end = [e for e in events if e["type"] == "span-end"][0]["span"]
        self.assertEqual(end["output"], "explicit")
        self.assertEqual(end["model"], "claude-x")
        self.assertEqual(
            end["usage"],
            {"promptTokens": 5, "completionTokens": 2, "cacheReadTokens": 0, "cacheWriteTokens": 0},
        )

    def test_threads_keep_separate_traces(self):
        scope, events = make()

        @scope.trace("t")
        def run(i):
            with scope.span(f"child-{i}"):
                pass

        ts = [threading.Thread(target=run, args=(i,)) for i in range(5)]
        for t in ts:
            t.start()
        for t in ts:
            t.join()
        roots = {e["span"]["id"]: e["span"]["traceId"] for e in events
                 if e["type"] == "span-start" and e["span"]["name"] == "t"}
        children = [e["span"] for e in events
                    if e["type"] == "span-start" and e["span"]["name"].startswith("child")]
        self.assertEqual(len(roots), 5)
        for c in children:
            self.assertEqual(roots[c["parentId"]], c["traceId"])


class AsyncTest(unittest.TestCase):
    def test_async_decorator_and_gather(self):
        scope, events = make()

        @scope.span(type="tool")
        async def tool(i):
            await asyncio.sleep(0.01)
            return i * 2

        @scope.trace("async-agent")
        async def agent():
            async with scope.span("prep") as s:
                s.set(output="ok")
            return await asyncio.gather(*(tool(i) for i in range(3)))

        async def main():
            return await asyncio.gather(agent(), agent())

        out = asyncio.run(main())
        self.assertEqual(out, [[0, 2, 4], [0, 2, 4]])
        for e in events:
            check_event(e)
        roots = {e["span"]["id"]: e["span"]["traceId"] for e in events
                 if e["type"] == "span-start" and e["span"]["name"] == "async-agent"}
        kids = [e["span"] for e in events
                if e["type"] == "span-start" and e["span"]["name"] != "async-agent"]
        self.assertEqual(len(roots), 2)
        self.assertEqual(len(kids), 8)
        for k in kids:
            self.assertIn(k["parentId"], roots)
            self.assertEqual(roots[k["parentId"]], k["traceId"])
        outs = sorted(e["span"].get("output") for e in events
                      if e["type"] == "span-end" and isinstance(e["span"].get("output"), int))
        self.assertEqual(outs, [0, 0, 2, 2, 4, 4])

    def test_async_error(self):
        scope, events = make()

        @scope.trace("boom")
        async def boom():
            raise KeyError("missing")

        with self.assertRaises(KeyError):
            asyncio.run(boom())
        end = [e for e in events if e["type"] == "span-end"][0]["span"]
        self.assertEqual(end["status"], "error")
        self.assertTrue(end["errorMessage"].startswith("KeyError: 'missing'"))


class ErrorTest(unittest.TestCase):
    def test_error_recorded_and_reraised_unchanged(self):
        scope, events = make()
        err = ValueError("bad input")

        def deep():
            raise err

        @scope.trace("fails")
        def fails():
            deep()

        with self.assertRaises(ValueError) as cm:
            fails()
        self.assertIs(cm.exception, err)
        end = [e for e in events if e["type"] == "span-end"][0]["span"]
        check_event({"type": "span-end", "span": end})
        self.assertEqual(end["status"], "error")
        lines = end["errorMessage"].split("\n")
        self.assertEqual(lines[0], "ValueError: bad input")
        self.assertTrue(lines[1].startswith("at deep ("), lines)  # innermost first
        self.assertTrue(all(l.startswith("at ") for l in lines[1:]))
        self.assertFalse(any("agentscope/client.py" in l for l in lines))
        self.assertNotIn("output", end)

    def test_context_manager_error(self):
        scope, events = make()
        with self.assertRaises(RuntimeError):
            with scope.span("cm"):
                raise RuntimeError("x")
        end = [e for e in events if e["type"] == "span-end"][0]["span"]
        self.assertEqual(end["status"], "error")
        self.assertIsNone(scope.current_span())

    def test_describe_error(self):
        self.assertEqual(describe_error("plain"), "plain")
        self.assertEqual(describe_error(ValueError()), "ValueError")
        self.assertLessEqual(len(describe_error(ValueError("x" * 10000))), 4000)

    def test_internal_failure_never_raises(self):
        scope, _ = make()

        def broken(_e):
            raise RuntimeError("queue broke")

        scope._enqueue = broken
        with scope.span("x") as s:
            s.set(output=1)
        self.assertEqual(scope.trace("y")(lambda: 5)(), 5)


class SamplingTest(unittest.TestCase):
    def test_children_follow_root(self):
        rolls = iter([0.9, 0.1])  # first trace unsampled, second sampled
        scope, events = make(sample_rate=0.5, random=lambda: next(rolls))
        for name in ("dropped", "kept"):
            with scope.trace(name):
                with scope.span(f"{name}-child"):
                    with scope.span(f"{name}-grandchild"):
                        pass
        names = sorted(e["span"]["name"] for e in events if e["type"] == "span-start")
        self.assertEqual(names, ["kept", "kept-child", "kept-grandchild"])
        self.assertEqual(len(events), 6)

    def test_rate_one_skips_random_and_zero_sends_nothing(self):
        def never():
            raise AssertionError("random called")

        scope, events = make(sample_rate=1, random=never)
        with scope.trace("a"):
            pass
        self.assertEqual(len(events), 2)
        scope0, events0 = make(sample_rate=0)
        with scope0.trace("a"):
            pass
        self.assertEqual(events0, [])

    def test_disabled_without_key_still_runs_code(self):
        scope = AgentScope(api_key="", debug=False)
        self.assertFalse(scope.enabled)
        self.assertEqual(scope.trace("x")(lambda a: a + 1)(1), 2)
        self.assertTrue(scope.flush(0.1))


class RedactionTest(unittest.TestCase):
    def test_redact_keys(self):
        r = redact_keys(["email"], patterns=[r"\b\d{16}\b"])
        out = r({
            "password": "p", "access_token": "t", "x-api-key": "k", "Authorization": "b",
            "client_secret": "s", "max_tokens": 10, "token_count": 3, "tokens": 4,
            "user": {"Email": "a@b.c", "list": [{"apiKey": "z"}, "card 1234123412341234 ok"]},
        })
        self.assertEqual(out["password"], "[redacted]")
        self.assertEqual(out["access_token"], "[redacted]")
        self.assertEqual(out["x-api-key"], "[redacted]")
        self.assertEqual(out["Authorization"], "[redacted]")
        self.assertEqual(out["client_secret"], "[redacted]")
        self.assertEqual(out["max_tokens"], 10)
        self.assertEqual(out["token_count"], 3)
        self.assertEqual(out["tokens"], 4)
        self.assertEqual(out["user"]["Email"], "[redacted]")
        self.assertEqual(out["user"]["list"][0]["apiKey"], "[redacted]")
        self.assertEqual(out["user"]["list"][1], "card [redacted] ok")

    def test_redact_options(self):
        r = redact_keys(["email"], defaults=False, replacement="***")
        self.assertEqual(r({"password": "p", "email": "e"}), {"password": "p", "email": "***"})

    def test_redactor_applied_to_input_and_output(self):
        seen = []

        def redact(value, info):
            seen.append(info)
            return redact_keys()(value)

        scope, events = make(redact=redact)

        @scope.trace("r")
        def f(api_key, q):
            return {"token": "secret-out", "a": q}

        f("sk-123", "hello")
        st = starts(events)["r"]
        self.assertEqual(st["input"], {"api_key": "[redacted]", "q": "hello"})
        end = [e for e in events if e["type"] == "span-end"][0]["span"]
        self.assertEqual(end["output"], {"token": "[redacted]", "a": "hello"})
        self.assertEqual(seen[0], {"field": "input", "name": "r", "type": "agent"})
        self.assertEqual(seen[1]["field"], "output")

    def test_one_arg_redactor_and_failing_redactor(self):
        scope, events = make(redact=lambda v: "masked")
        with scope.span("a", input={"x": 1}):
            pass
        self.assertEqual(starts(events)["a"]["input"], "masked")

        def bad(v, info):
            raise ValueError("nope")

        scope2, events2 = make(redact=bad)
        with scope2.span("b", input={"x": 1}) as s:
            s.set(output="o")
        self.assertEqual(starts(events2)["b"]["input"], "[redaction failed]")
        self.assertEqual(events2[1]["span"]["output"], "[redaction failed]")


class SerialisationTest(unittest.TestCase):
    def test_arbitrary_objects(self):
        import dataclasses
        import datetime
        import uuid as uuidlib

        @dataclasses.dataclass
        class Point:
            x: int
            y: int

        class Opaque:
            def __repr__(self):
                return "<Opaque>"

        cyc = {"a": 1}
        cyc["self"] = cyc
        scope, events = make()
        value = {
            "p": Point(1, 2), "o": Opaque(), "c": cyc, "s": {3}, "t": (1, 2), "f": len,
            "e": ValueError("v"), "d": datetime.datetime(2026, 1, 1), "n": float("nan"),
            "u": uuidlib.UUID(int=0), "b": b"bytes", 5: "intkey",
        }
        with scope.span("ser", input=value):
            pass
        inp = starts(events)["ser"]["input"]
        check_event(events[0])
        self.assertEqual(inp["p"], {"x": 1, "y": 2})
        self.assertEqual(inp["o"], "<Opaque>")
        self.assertEqual(inp["c"], {"a": 1, "self": "[Circular]"})
        self.assertEqual(inp["s"], [3])
        self.assertEqual(inp["t"], [1, 2])
        self.assertEqual(inp["f"], "[Function len]")
        self.assertEqual(inp["e"], {"name": "ValueError", "message": "v"})
        self.assertEqual(inp["d"], "2026-01-01T00:00:00")
        self.assertIsNone(inp["n"])
        self.assertEqual(inp["b"], "bytes")
        self.assertEqual(inp["5"], "intkey")

    def test_snapshot_taken_at_record_time(self):
        scope, events = make()
        data = {"items": [1]}
        with scope.span("snap", input=data):
            data["items"].append(2)
        self.assertEqual(starts(events)["snap"]["input"], {"items": [1]})

    def test_limits_applied(self):
        scope, events = make()
        with scope.span("x" * 300, tags=[f"t{i}" * 40 for i in range(60)],
                        attributes={"n": 1}, model="m" * 200):
            pass
        check_event(events[0])
        self.assertEqual(events[0]["span"]["attributes"], {"n": "1"})


class TransportTest(unittest.TestCase):
    def setUp(self):
        self.server = FakeIngest()

    def tearDown(self):
        self.server.close()

    def scope(self, **kw):
        kw.setdefault("debug", False)
        return AgentScope(api_key="as_live_abc", endpoint=self.server.url + "/", **kw)

    def test_batches_and_flush(self):
        scope = self.scope(max_batch=10, flush_interval=60)
        for i in range(12):  # 24 events
            with scope.span(f"s{i}", input={"i": i}):
                pass
        self.assertTrue(scope.flush(5))
        sizes = [len(b["batch"]) for _, b in self.server.requests]
        self.assertTrue(all(n <= 10 for n in sizes), sizes)
        self.assertEqual(sum(sizes), 24)
        headers = self.server.requests[0][0]
        self.assertEqual(headers.get("Authorization") or headers.get("authorization"),
                         "Bearer as_live_abc")
        for e in self.server.events():
            check_event(e)
        self.assertEqual(scope.dropped, 0)

    def test_timer_flushes_without_explicit_flush(self):
        scope = self.scope(flush_interval=0.05)
        with scope.span("timed"):
            pass
        for _ in range(100):
            if len(self.server.events()) == 2:
                break
            threading.Event().wait(0.02)
        self.assertEqual(len(self.server.events()), 2)

    def test_tracing_does_not_block(self):
        self.server.statuses = [500] * 10
        scope = self.scope(flush_interval=60)
        scope.retry_delay = 0.3
        import time
        t0 = time.perf_counter()
        for i in range(200):
            with scope.span("fast"):
                pass
        self.assertLess(time.perf_counter() - t0, 0.5)
        scope.flush(5)

    def test_retry_once_then_succeed(self):
        self.server.statuses = [503]
        scope = self.scope()
        scope.retry_delay = 0.01
        with scope.span("r"):
            pass
        self.assertTrue(scope.flush(5))
        self.assertEqual(len(self.server.requests), 2)
        self.assertEqual(scope.dropped, 0)

    def test_drop_after_second_failure(self):
        self.server.statuses = [500, 500]
        scope = self.scope()
        scope.retry_delay = 0.01
        with scope.span("r"):
            pass
        self.assertTrue(scope.flush(5))
        self.assertEqual(scope.dropped, 2)

    def test_400_and_401_not_retried_not_counted(self):
        self.server.statuses = [400, 401]
        scope = self.scope(max_batch=2)
        scope.retry_delay = 0.01
        for n in ("a", "b"):
            with scope.span(n):
                pass
        self.assertTrue(scope.flush(5))
        self.assertEqual(len(self.server.requests), 2)
        self.assertEqual(scope.dropped, 0)

    def test_unreachable_endpoint_drops(self):
        scope = AgentScope(api_key="k", endpoint="http://127.0.0.1:9", debug=False, timeout=1)
        scope.retry_delay = 0.01
        with scope.span("x"):
            pass
        self.assertTrue(scope.flush(5))
        self.assertEqual(scope.dropped, 2)

    def test_bounded_queue_drops_oldest(self):
        scope = self.scope(max_queue=3, max_batch=100, flush_interval=60)
        for i in range(5):
            scope._enqueue({"type": "span-start", "span": {"id": str(i)}})
        self.assertEqual(scope.dropped, 2)
        self.assertEqual([e["span"]["id"] for e in scope._queue], ["2", "3", "4"])
        scope._queue.clear()


if __name__ == "__main__":
    unittest.main()


TP = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"


class TraceContextTest(unittest.TestCase):
    def test_w3c_ids_and_inject(self):
        scope, events = make()
        with scope.trace("planner"):
            with scope.span("call billing agent"):
                meta = scope.inject({"kind": "message"})
        st = starts(events)
        root, call = st["planner"], st["call billing agent"]
        self.assertRegex(root["traceId"], r"^[0-9a-f]{32}$")
        self.assertRegex(call["id"], r"^[0-9a-f]{16}$")
        self.assertEqual(meta, {"kind": "message", "traceparent": f"00-{root['traceId']}-{call['id']}-01"})
        self.assertIsNone(scope.traceparent())  # outside any span
        self.assertEqual(scope.inject({}), {})

    def test_continue_remote_trace(self):
        scope, events = make()
        with scope.trace("billing-agent", parent={"TraceParent": TP}):
            with scope.span("lookup"):
                pass
        with scope.trace("malformed", parent="00-xyz"):
            pass
        st = starts(events)
        self.assertEqual(st["billing-agent"]["traceId"], "4bf92f3577b34da6a3ce929d0e0e4736")
        self.assertEqual(st["billing-agent"]["parentId"], "00f067aa0ba902b7")
        self.assertEqual(st["lookup"]["parentId"], st["billing-agent"]["id"])
        self.assertIsNone(st["malformed"]["parentId"])
        self.assertNotEqual(st["malformed"]["traceId"], st["billing-agent"]["traceId"])

    def test_unsampled_parent_drops_trace(self):
        scope, events = make()
        with scope.trace("billing-agent", parent=TP[:-2] + "00"):
            pass
        self.assertEqual(starts(events), {})

    def test_parse_traceparent(self):
        self.assertEqual(
            parse_traceparent(TP), ("4bf92f3577b34da6a3ce929d0e0e4736", "00f067aa0ba902b7", True)
        )
        self.assertIsNone(parse_traceparent(f"00-{'0' * 32}-00f067aa0ba902b7-01"))
        self.assertIsNone(parse_traceparent({"traceparent": 42}))
        self.assertIsNone(parse_traceparent(None))
        self.assertIsNone(parse_traceparent(object()))
