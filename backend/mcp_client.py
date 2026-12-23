"""Custom async MCP v2 Streamable HTTP client bridge for LangChain/LangGraph.

Avoids langchain-mcp-adapters (incompatible with mcp 2.x) and uses the official
mcp.client.streamable_http API directly with httpx2.
"""

from __future__ import annotations

import asyncio
import json
import os
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from typing import Any, Optional

import httpx2
from langchain_core.tools import StructuredTool
from mcp.client.session import ClientSession
from mcp.client.streamable_http import streamable_http_client
from pydantic import BaseModel, Field, create_model

DEFAULT_MCP_SERVER_URL = "http://127.0.0.1:8000/mcp"
MCP_REQUEST_TIMEOUT_S = 30.0

_UNSUPPORTED_SCHEMA_KEYS = {
    "$schema",
    "$defs",
    "definitions",
    "additionalProperties",
    "title",
}

_SENSITIVE_ARG_KEYS = {
    "authorization",
    "token",
    "password",
    "api_key",
    "secret",
}

ToolStartCallback = Callable[[str, dict[str, Any]], Awaitable[None]]
ToolEndCallback = Callable[[dict[str, Any]], Awaitable[None]]


def get_mcp_server_url() -> str:
    return os.getenv("MCP_SERVER_URL", DEFAULT_MCP_SERVER_URL).strip() or DEFAULT_MCP_SERVER_URL


def sanitize_args(args: dict[str, Any]) -> dict[str, Any]:
    """Redact potentially sensitive keys before recording traces or streaming events."""
    cleaned: dict[str, Any] = {}
    for key, value in args.items():
        if key.lower() in _SENSITIVE_ARG_KEYS:
            cleaned[key] = "***"
        elif isinstance(value, dict):
            cleaned[key] = sanitize_args(value)
        else:
            cleaned[key] = value
    return cleaned


def _resolve_ref(schema: dict[str, Any], defs: dict[str, Any]) -> dict[str, Any]:
    ref = schema.get("$ref")
    if isinstance(ref, str) and ref.startswith("#/"):
        name = ref.rsplit("/", 1)[-1]
        if name in defs and isinstance(defs[name], dict):
            merged = dict(defs[name])
            for k, v in schema.items():
                if k != "$ref":
                    merged[k] = v
            return merged
    return schema


def normalize_json_schema_for_gemini(
    schema: dict[str, Any] | None,
    defs: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Normalize MCP JSON Schema into a Gemini-safe subset.

    - Inlines local ``$ref`` definitions.
    - Collapses nullable ``anyOf: [T, {"type": "null"}]`` into ``T`` + ``nullable=True``.
    - Strips unsupported keys (``$schema``, ``additionalProperties``, ``title``, ``$defs``).
    """
    if not isinstance(schema, dict):
        return {"type": "object", "properties": {}}

    all_defs = dict(defs or {})
    if isinstance(schema.get("$defs"), dict):
        all_defs.update(schema["$defs"])
    if isinstance(schema.get("definitions"), dict):
        all_defs.update(schema["definitions"])

    resolved = _resolve_ref(schema, all_defs)

    # Collapse anyOf nullable patterns
    if "anyOf" in resolved and isinstance(resolved["anyOf"], list):
        branches = [_resolve_ref(b, all_defs) for b in resolved["anyOf"] if isinstance(b, dict)]
        non_null = [b for b in branches if b.get("type") != "null"]
        has_null = any(b.get("type") == "null" for b in branches)
        if len(non_null) == 1:
            collapsed = normalize_json_schema_for_gemini(non_null[0], all_defs)
            if has_null:
                collapsed["nullable"] = True
            for k in ("description", "default"):
                if k in resolved and k not in collapsed:
                    collapsed[k] = resolved[k]
            return collapsed
        cleaned_branches = [normalize_json_schema_for_gemini(b, all_defs) for b in non_null]
        out: dict[str, Any] = {"anyOf": cleaned_branches}
        if "description" in resolved:
            out["description"] = resolved["description"]
        return out

    result: dict[str, Any] = {}
    for key, value in resolved.items():
        if key in _UNSUPPORTED_SCHEMA_KEYS:
            continue
        if key == "properties" and isinstance(value, dict):
            result["properties"] = {
                prop_name: normalize_json_schema_for_gemini(prop_schema, all_defs)
                for prop_name, prop_schema in value.items()
            }
        elif key == "items" and isinstance(value, dict):
            result["items"] = normalize_json_schema_for_gemini(value, all_defs)
        else:
            result[key] = value
    return result


def _json_type_to_py_type(prop_schema: dict[str, Any]) -> Any:
    schema_type = prop_schema.get("type")
    if schema_type == "string":
        return str
    if schema_type == "integer":
        return int
    if schema_type == "number":
        return float
    if schema_type == "boolean":
        return bool
    if schema_type == "array":
        items_schema = prop_schema.get("items")
        if isinstance(items_schema, dict):
            return list[_json_type_to_py_type(items_schema)]  # type: ignore[valid-type]
        return list[Any]
    if schema_type == "object":
        return dict[str, Any]
    return Any


def _build_args_model(tool_name: str, input_schema: dict[str, Any] | None) -> type[BaseModel]:
    normalized = normalize_json_schema_for_gemini(input_schema)
    properties = normalized.get("properties") or {}
    required = set(normalized.get("required") or [])

    fields: dict[str, Any] = {}
    for prop_name, prop_schema in properties.items():
        py_type = _json_type_to_py_type(prop_schema)
        is_nullable = bool(prop_schema.get("nullable"))
        is_required = prop_name in required and not ("default" in prop_schema)
        description = prop_schema.get("description")

        if is_required:
            field_type = Optional[py_type] if is_nullable else py_type
            fields[prop_name] = (field_type, Field(..., description=description))
        else:
            default_val = prop_schema.get("default", None)
            if default_val is None:
                field_type = Optional[py_type]
            else:
                field_type = Optional[py_type] if is_nullable else py_type
            fields[prop_name] = (
                field_type,
                Field(default=default_val, description=description),
            )

    model_name = f"{''.join(part.title() for part in tool_name.split('_'))}Args"
    return create_model(model_name, **fields)


def parse_mcp_call_result(result: Any) -> dict[str, Any]:
    """Extract a JSON dict from an MCP CallToolResult (v2 snake_case or v1 camelCase)."""
    structured = getattr(result, "structured_content", None)
    if structured is None:
        structured = getattr(result, "structuredContent", None)
    if structured is not None:
        return dict(structured)
    for block in getattr(result, "content", []) or []:
        text = getattr(block, "text", None)
        if text:
            try:
                parsed = json.loads(text)
                if isinstance(parsed, dict):
                    return parsed
                return {"result": parsed}
            except json.JSONDecodeError:
                return {"text": text}
    is_error = getattr(result, "is_error", None)
    if is_error is None:
        is_error = getattr(result, "isError", False)
    return {"ok": not bool(is_error)}


def summarize_tool_result(tool_name: str, payload: dict[str, Any]) -> str:
    """Produce a concise single-line summary for SSE trace events."""
    if not payload.get("ok", True):
        return str(payload.get("reason") or payload.get("error") or "Tool call rejected.")
    if tool_name == "search_restaurants":
        return f"Found {payload.get('count', len(payload.get('restaurants') or []))} restaurant(s)."
    if tool_name == "get_menu":
        rest = (payload.get("restaurant") or {}).get("name", "restaurant")
        return f"Loaded {len(payload.get('dishes') or [])} dish(es) from {rest}."
    if tool_name == "add_to_cart":
        return (
            f"Cart updated: {payload.get('cart_total_items', 0)} item(s), "
            f"subtotal ₹{payload.get('cart_subtotal', 0)}."
        )
    if tool_name == "view_cart":
        return (
            f"Cart has {payload.get('total_items', 0)} item(s), "
            f"total ₹{payload.get('total_amount', 0)}."
        )
    if tool_name == "preview_order":
        extra = " (extra confirmation required > ₹2,000)" if payload.get("requires_extra_confirm") else ""
        return f"Order preview ready: ₹{payload.get('total_amount', 0)}{extra}."
    if tool_name == "place_order":
        return f"Order {payload.get('order_id')} placed (status: {payload.get('status')})."
    if tool_name == "track_order":
        return f"Order {payload.get('order_id')} status: {payload.get('status')}."
    if tool_name == "cancel_order":
        return f"Order {payload.get('order_id')} cancelled."
    return "OK"


@asynccontextmanager
async def open_mcp_tools(
    bearer_token: str,
    mcp_url: str | None = None,
    timeout_s: float = MCP_REQUEST_TIMEOUT_S,
) -> AsyncIterator[tuple[ClientSession, list[StructuredTool], dict[str, StructuredTool]]]:
    """Open an authenticated MCP v2 session and build LangChain StructuredTools."""
    url = mcp_url or get_mcp_server_url()
    headers = {"Authorization": f"Bearer {bearer_token}"}

    async with httpx2.AsyncClient(headers=headers, timeout=timeout_s) as http_client:
        async with streamable_http_client(url, http_client=http_client) as (read, write):
            async with ClientSession(read, write) as session:
                await asyncio.wait_for(session.initialize(), timeout=timeout_s)
                tools_response = await asyncio.wait_for(session.list_tools(), timeout=timeout_s)

                lc_tools: list[StructuredTool] = []
                tool_map: dict[str, StructuredTool] = {}

                for mcp_tool in tools_response.tools:
                    raw_schema = getattr(mcp_tool, "input_schema", None)
                    if raw_schema is None:
                        raw_schema = getattr(mcp_tool, "inputSchema", None)
                    args_schema = _build_args_model(mcp_tool.name, raw_schema)
                    wrapped = _make_structured_tool(
                        session=session,
                        tool_name=mcp_tool.name,
                        description=mcp_tool.description or f"MCP tool {mcp_tool.name}",
                        args_schema=args_schema,
                        timeout_s=timeout_s,
                    )
                    lc_tools.append(wrapped)
                    tool_map[mcp_tool.name] = wrapped

                yield session, lc_tools, tool_map


def _make_structured_tool(
    session: ClientSession,
    tool_name: str,
    description: str,
    args_schema: type[BaseModel],
    timeout_s: float,
) -> StructuredTool:
    async def _invoke(**kwargs: Any) -> dict[str, Any]:
        # Omit explicit None values so MCP server defaults apply cleanly.
        clean_args = {k: v for k, v in kwargs.items() if v is not None}
        result = await asyncio.wait_for(
            session.call_tool(tool_name, clean_args),
            timeout=timeout_s,
        )
        return parse_mcp_call_result(result)

    return StructuredTool.from_function(
        coroutine=_invoke,
        name=tool_name,
        description=description,
        args_schema=args_schema,
    )


async def execute_mcp_tool_with_trace(
    tool_map: dict[str, StructuredTool],
    tool_name: str,
    args: dict[str, Any],
    trace: list[dict[str, Any]],
    on_tool_start: ToolStartCallback | None = None,
    on_tool_end: ToolEndCallback | None = None,
) -> dict[str, Any]:
    """Execute a wrapped MCP tool asynchronously and append a structured trace record."""
    safe_args = sanitize_args(args)
    if on_tool_start is not None:
        await on_tool_start(tool_name, safe_args)

    start = time.perf_counter()
    try:
        tool = tool_map.get(tool_name)
        if tool is None:
            payload: dict[str, Any] = {
                "ok": False,
                "reason": f"Unknown tool '{tool_name}'.",
            }
        else:
            payload = await tool.ainvoke(args)
            if not isinstance(payload, dict):
                payload = {"ok": True, "result": payload}
    except asyncio.TimeoutError:
        payload = {
            "ok": False,
            "reason": f"Tool '{tool_name}' timed out after {MCP_REQUEST_TIMEOUT_S:.0f}s.",
        }
    except Exception as exc:
        payload = {
            "ok": False,
            "reason": f"Tool '{tool_name}' failed: {exc}",
        }

    duration_ms = int(round((time.perf_counter() - start) * 1000))
    ok = bool(payload.get("ok", True))
    summary = summarize_tool_result(tool_name, payload)
    record: dict[str, Any] = {
        "tool": tool_name,
        "args": safe_args,
        "duration_ms": duration_ms,
        "ok": ok,
        "summary": summary,
    }
    if not ok:
        record["error"] = str(payload.get("reason") or payload.get("error") or summary)
    trace.append(record)

    if on_tool_end is not None:
        await on_tool_end(record)
    return payload
