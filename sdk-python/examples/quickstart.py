"""Sends one trace named "python-quickstart" to AgentScope.

    AGENTSCOPE_API_KEY=as_live_... PYTHONPATH=src python3 examples/quickstart.py
"""

from agentscope import AgentScope, redact_keys

scope = AgentScope(redact=redact_keys())


@scope.span(type="tool")
def lookup_order(order_id: str) -> dict:
    return {"order_id": order_id, "status": "shipped"}


@scope.trace(name="python-quickstart", user_id="u_42", tags=["python", "example"])
def agent(question: str, api_key: str = "sk-not-sent") -> str:
    with scope.span("plan", type="llm", input={"question": question}) as s:
        s.set(
            output="call lookup_order",
            model="claude-opus-5-5",
            usage={"promptTokens": 120, "completionTokens": 12},
        )
    order = lookup_order("4471")
    return f"Order {order['order_id']} is {order['status']}."


if __name__ == "__main__":
    print(agent("Where is order 4471?"))
    print("delivered:", scope.flush(timeout=10), "dropped:", scope.dropped)
