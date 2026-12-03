"""AgentScope Python SDK: observability for AI agents."""

from .anthropic_wrapper import wrap_anthropic
from .mcp_wrapper import wrap_mcp_session
from .openai_wrapper import wrap_openai
from .client import AgentScope, SpanHandle, describe_error, get_default_scope, parse_traceparent
from .redact import redact_keys

__all__ = [
    "AgentScope",
    "SpanHandle",
    "describe_error",
    "get_default_scope",
    "parse_traceparent",
    "redact_keys",
    "wrap_anthropic",
    "wrap_mcp_session",
    "wrap_openai",
]
__version__ = "0.1.0"
