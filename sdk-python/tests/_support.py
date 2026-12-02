"""Shared test helpers: import path, a fake ingest server, and a schema check
mirroring packages/schema/src/span.ts."""

import json
import os
import re
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))


class FakeIngest:
    """Local http.server that records POST /v1/ingest bodies.

    ``statuses`` is a list of response codes to return in order (then 202).
    """

    def __init__(self, statuses=None):
        self.requests = []  # (headers, body dict)
        self.statuses = list(statuses or [])
        self.lock = threading.Lock()
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                length = int(self.headers.get("content-length", 0))
                raw = self.rfile.read(length)
                with outer.lock:
                    status = outer.statuses.pop(0) if outer.statuses else 202
                    if self.path == "/v1/ingest":
                        outer.requests.append((dict(self.headers), json.loads(raw)))
                body = json.dumps({"accepted": 1}).encode()
                self.send_response(status)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *a):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def events(self):
        with self.lock:
            return [e for _, body in self.requests for e in body["batch"]]

    def close(self):
        self.server.shutdown()
        self.server.server_close()


def collect(scope):
    """Capture events in memory instead of sending them."""
    events = []
    scope._enqueue = events.append  # type: ignore[method-assign]
    return events


# --- schema check (mirror of the Zod contract) ------------------------------

ISO = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$")
START_KEYS = {
    "id", "traceId", "parentId", "name", "type", "startTime", "input", "model",
    "provider", "sessionId", "userId", "tags", "attributes",
}
END_KEYS = {"id", "traceId", "endTime", "output", "status", "errorMessage", "model", "usage"}
USAGE_KEYS = {"promptTokens", "completionTokens", "cacheReadTokens", "cacheWriteTokens"}


def check_event(ev):
    """Raises AssertionError if ``ev`` wouldn't pass IngestEvent validation."""
    assert set(ev) == {"type", "span"}, ev
    s = ev["span"]
    _id(s["id"])
    _id(s["traceId"])
    json.dumps(ev)  # plain JSON only
    if ev["type"] == "span-start":
        assert set(s) <= START_KEYS, set(s) - START_KEYS
        assert s.get("parentId") is None or _id(s["parentId"])
        assert isinstance(s["name"], str) and 1 <= len(s["name"]) <= 256
        assert s.get("type", "custom") in ("agent", "llm", "tool", "retrieval", "custom")
        assert ISO.match(s["startTime"]), s["startTime"]
        for k, n in (("model", 128), ("provider", 64), ("sessionId", 256), ("userId", 256)):
            if k in s:
                assert isinstance(s[k], str) and len(s[k]) <= n
        if "tags" in s:
            assert len(s["tags"]) <= 50 and all(isinstance(t, str) and len(t) <= 64 for t in s["tags"])
        if "attributes" in s:
            assert all(isinstance(k, str) and isinstance(v, str) for k, v in s["attributes"].items())
    elif ev["type"] == "span-end":
        assert set(s) <= END_KEYS, set(s) - END_KEYS
        assert ISO.match(s["endTime"]), s["endTime"]
        assert s.get("status", "ok") in ("ok", "error")
        if "errorMessage" in s:
            assert isinstance(s["errorMessage"], str) and len(s["errorMessage"]) <= 4096
        if "model" in s:
            assert isinstance(s["model"], str) and len(s["model"]) <= 128
        if "usage" in s:
            assert set(s["usage"]) <= USAGE_KEYS
            assert all(isinstance(v, int) and v >= 0 for v in s["usage"].values())
    else:
        raise AssertionError(f"bad type {ev['type']}")


def _id(v):
    assert isinstance(v, str) and 1 <= len(v) <= 128, v
    return True
