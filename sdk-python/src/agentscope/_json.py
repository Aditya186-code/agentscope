"""JSON-safe snapshots of arbitrary Python values. Never raises."""

from __future__ import annotations

import dataclasses
import datetime as _dt
import decimal
import enum
import math
import types
import uuid
from typing import Any

_MAX_DEPTH = 64


def to_json_safe(value: Any) -> Any:
    """Copy ``value`` into plain JSON types (dict/list/str/int/float/bool/None).

    Cycles become ``"[Circular]"``, unknown objects their ``repr``. Taken at record
    time so later mutation by user code doesn't change what is sent.
    """
    try:
        return _convert(value, set(), 0)
    except Exception:
        return _safe_repr(value)


def _safe_repr(value: Any) -> str:
    try:
        return repr(value)
    except Exception:
        return "[unserializable]"


def _convert(v: Any, path: set, depth: int) -> Any:
    if v is None or isinstance(v, (bool, str)):
        return v
    if isinstance(v, int) and not isinstance(v, enum.Enum):
        return int(v)
    if isinstance(v, float):
        return float(v) if math.isfinite(v) else None  # like JSON.stringify(NaN)
    if depth > _MAX_DEPTH:
        return "[MaxDepth]"
    if isinstance(v, enum.Enum):
        return _convert(v.value, path, depth + 1)
    if isinstance(v, (_dt.datetime, _dt.date, _dt.time)):
        return v.isoformat()
    if isinstance(v, (decimal.Decimal, uuid.UUID, complex)):
        return str(v)
    if isinstance(v, (bytes, bytearray, memoryview)):
        return bytes(v).decode("utf-8", errors="replace")
    if isinstance(v, BaseException):
        return {"name": type(v).__name__, "message": str(v)}
    if isinstance(v, (types.FunctionType, types.BuiltinFunctionType, types.MethodType)):
        return f"[Function {getattr(v, '__name__', 'anonymous')}]"
    if isinstance(v, type):
        return f"[Class {v.__name__}]"

    oid = id(v)
    if oid in path:
        return "[Circular]"
    path.add(oid)
    try:
        return _convert_container(v, path, depth + 1)
    finally:
        path.discard(oid)


def _convert_container(v: Any, path: set, depth: int) -> Any:
    if isinstance(v, dict):
        return {_key(k): _convert(x, path, depth) for k, x in v.items()}
    if isinstance(v, tuple) and hasattr(v, "_asdict"):  # namedtuple
        return {k: _convert(x, path, depth) for k, x in v._asdict().items()}
    if isinstance(v, (list, tuple, set, frozenset)):
        return [_convert(x, path, depth) for x in v]
    if dataclasses.is_dataclass(v):
        return {f.name: _convert(getattr(v, f.name, None), path, depth) for f in dataclasses.fields(v)}
    # pydantic v2 / v1 (the anthropic SDK's response types)
    dump = getattr(v, "model_dump", None)
    if dump is None and hasattr(v, "__fields__"):
        dump = getattr(v, "dict", None)
    if callable(dump):
        try:
            return _convert(dump(), path, depth)
        except Exception:
            pass
    if isinstance(v, types.SimpleNamespace):
        return {k: _convert(x, path, depth) for k, x in vars(v).items()}
    return _safe_repr(v)


def _key(k: Any) -> str:
    if isinstance(k, enum.Enum):
        k = k.value
    if isinstance(k, str):
        return k
    if isinstance(k, bool):
        return "true" if k else "false"
    if k is None:
        return "null"
    return str(k)
