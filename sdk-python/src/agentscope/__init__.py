"""AgentScope Python SDK: observability for AI agents."""

from .anthropic_wrapper import wrap_anthropic
from .mcp_wrapper import wrap_mcp_session
from .client import AgentScope, SpanHandle, describe_error, get_default_scope
from .redact import redact_keys

__all__ = [
    "AgentScope",
    "SpanHandle",
    "describe_error",
    "get_default_scope",
    "redact_keys",
    "wrap_anthropic",
    "wrap_mcp_session",
]
__version__ = "0.1.0"
