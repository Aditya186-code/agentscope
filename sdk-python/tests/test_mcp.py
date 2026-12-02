import asyncio
import unittest
from types import SimpleNamespace

from _support import check_event, collect

from agentscope import AgentScope, wrap_mcp_session


class FakeSession:
    server_info = SimpleNamespace(serverInfo=SimpleNamespace(name="weather-server"))

    async def call_tool(self, name, arguments=None, read_timeout_seconds=None):
        if name == "broken":
            return SimpleNamespace(
                isError=True, content=[SimpleNamespace(type="text", text="city not found")],
                structuredContent=None,
            )
        return {"content": [{"type": "text", "text": f"sunny in {arguments['city']}"}]}


class McpTest(unittest.TestCase):
    def test_records_tool_calls_and_errors(self):
        scope = AgentScope(api_key="as_live_test")
        events = collect(scope)
        session = wrap_mcp_session(FakeSession(), scope)
        self.assertIs(wrap_mcp_session(session, scope), session)

        async def run():
            with scope.trace("agent"):
                ok = await session.call_tool("forecast", {"city": "Oslo"})
            bad = await session.call_tool("broken", {})
            return ok, bad

        ok, bad = asyncio.run(run())
        self.assertEqual(ok["content"][0]["text"], "sunny in Oslo")
        self.assertTrue(bad.isError)  # returned, not raised
        for e in events:
            check_event(e)
        starts = {e["span"]["name"]: e["span"] for e in events if e["type"] == "span-start"}
        ends = {e["span"]["id"]: e["span"] for e in events if e["type"] == "span-end"}
        tool = starts["forecast"]
        self.assertEqual(tool["type"], "tool")
        self.assertEqual(tool["input"], {"city": "Oslo"})
        self.assertEqual(tool["attributes"]["mcp.server"], "weather-server")
        self.assertEqual(tool["parentId"], starts["agent"]["id"])
        self.assertEqual(ends[tool["id"]]["status"], "ok")
        broken = ends[starts["broken"]["id"]]
        self.assertEqual(broken["status"], "error")
        self.assertIn("city not found", broken["errorMessage"])


if __name__ == "__main__":
    unittest.main()
