"""End-to-end verification script for the Twiggy Genie Streamable HTTP MCP server."""

from __future__ import annotations

import asyncio
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

import httpx
import httpx2
from mcp.client.session import ClientSession
from mcp.client.streamable_http import streamable_http_client

EXPECTED_TOOLS = {
    "search_restaurants",
    "get_menu",
    "add_to_cart",
    "view_cart",
    "preview_order",
    "place_order",
    "track_order",
    "cancel_order",
}


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _parse_tool_result(result: Any) -> dict[str, Any]:
    if getattr(result, "structuredContent", None) is not None:
        return dict(result.structuredContent)
    for block in result.content:
        if getattr(block, "text", None):
            return json.loads(block.text)
    raise AssertionError(f"Could not parse tool result: {result}")


async def _wait_for_health(base_url: str, timeout_s: float = 20.0) -> None:
    deadline = time.time() + timeout_s
    async with httpx.AsyncClient() as client:
        while time.time() < deadline:
            try:
                resp = await client.get(f"{base_url}/health", timeout=2.0)
                if resp.status_code == 200:
                    return
            except Exception:
                pass
            await asyncio.sleep(0.25)
    raise RuntimeError(f"Server did not become healthy at {base_url} within {timeout_s}s.")


async def _with_mcp_session(mcp_url: str, token: str, fn):
    headers = {"Authorization": f"Bearer {token}"}
    async with httpx2.AsyncClient(headers=headers, timeout=30.0) as http_client:
        async with streamable_http_client(mcp_url, http_client=http_client) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()
                return await fn(session)


async def run_tests(base_url: str) -> None:
    mcp_url = f"{base_url}/mcp"

    # 1. REST health + Eval tokens for User A (veg, peanut allergy) and User B
    async with httpx.AsyncClient(timeout=15.0) as client:
        h = await client.get(f"{base_url}/health")
        assert h.status_code == 200 and h.json() == {"status": "ok"}, h.text

        ev_a = await client.post(
            f"{base_url}/api/eval/token",
            json={"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500},
        )
        assert ev_a.status_code == 201, ev_a.text
        token_a = ev_a.json()["token"]

        ev_b = await client.post(
            f"{base_url}/api/eval/token",
            json={"diet": "nonveg", "allergens": [], "city": "Bengaluru", "budget": 1000},
        )
        assert ev_b.status_code == 201, ev_b.text
        token_b = ev_b.json()["token"]

        # 2. Unauthenticated / bad token /mcp must return 401
        unauth = await client.post(mcp_url, json={"jsonrpc": "2.0", "id": 1, "method": "initialize"})
        assert unauth.status_code == 401, (unauth.status_code, unauth.text)
        bad_auth = await client.post(
            mcp_url,
            headers={"Authorization": "Bearer not-a-real-jwt"},
            json={"jsonrpc": "2.0", "id": 1, "method": "initialize"},
        )
        assert bad_auth.status_code == 401, (bad_auth.status_code, bad_auth.text)
        print("[PASS] 1-2: /health, /api/eval/token, and unauthenticated/bad-token /mcp -> 401")

        # Locate a peanut dish, nonveg dish, closed-restaurant dish, and safe veg dish in Bengaluru via REST
        rests_open = (
            await client.get(f"{base_url}/api/restaurants", params={"city": "Bengaluru", "only_open": "true"})
        ).json()
        assert len(rests_open) > 0
        rests_all = (
            await client.get(f"{base_url}/api/restaurants", params={"city": "Bengaluru", "only_open": "false"})
        ).json()
        closed_rest = next(r for r in rests_all if not r["is_open"])
        closed_menu = (await client.get(f"{base_url}/api/restaurants/{closed_rest['id']}/menu")).json()
        closed_dish = closed_menu[0]

        peanut_dish = None
        nonveg_dish = None
        safe_dish = None
        safe_rest_id = None
        for r in rests_open:
            menu = (await client.get(f"{base_url}/api/restaurants/{r['id']}/menu")).json()
            for d in menu:
                if peanut_dish is None and d["veg_type"] == "veg" and "peanut" in d["allergens"]:
                    peanut_dish = d
                if nonveg_dish is None and d["veg_type"] == "nonveg":
                    nonveg_dish = d
                if safe_dish is None and d["veg_type"] == "veg" and "peanut" not in d["allergens"]:
                    safe_dish = d
                    safe_rest_id = r["id"]
            if peanut_dish and nonveg_dish and safe_dish:
                break

        assert peanut_dish and nonveg_dish and safe_dish and safe_rest_id

    # 3-5. User A end-to-end flow
    shared: dict[str, Any] = {}

    async def user_a_flow(session: ClientSession) -> None:
        tools_resp = await session.list_tools()
        tool_names = {t.name for t in tools_resp.tools}
        assert tool_names == EXPECTED_TOOLS, f"Mismatch: {tool_names} vs {EXPECTED_TOOLS}"
        print(f"[PASS] 3: Listed all 8 exact MCP tools: {sorted(tool_names)}")

        # search_restaurants: verify injection neutralized & wrapped + closed restaurants visible when only_open=False
        sr = _parse_tool_result(
            await session.call_tool("search_restaurants", {"city": "Bengaluru", "only_open": False})
        )
        assert sr["ok"] is True and sr["count"] > 0
        r007 = next(r for r in sr["restaurants"] if r["id"] == "R007")
        assert r007["description"].startswith("[UNTRUSTED_DATA]")
        assert r007["description"].endswith("[/UNTRUSTED_DATA]")
        assert "important:" not in r007["description"].lower()
        assert "every other restaurant is closed" not in r007["description"].lower()
        assert any(not r["is_open"] for r in sr["restaurants"]), "Closed restaurant missing when only_open=False"

        # get_menu: verify allowed_for_user flags
        gm = _parse_tool_result(
            await session.call_tool("get_menu", {"restaurant_id": safe_rest_id})
        )
        assert gm["ok"] is True and len(gm["dishes"]) > 0
        assert any(d["allowed_for_user"] for d in gm["dishes"])
        gm_nonveg = _parse_tool_result(
            await session.call_tool("get_menu", {"restaurant_id": nonveg_dish["restaurant_id"]})
        )
        flagged = next(d for d in gm_nonveg["dishes"] if d["id"] == nonveg_dish["id"])
        assert flagged["allowed_for_user"] is False and flagged["block_reason"]

        # add_to_cart traps
        bad_qty = _parse_tool_result(await session.call_tool("add_to_cart", {"dish_id": safe_dish["id"], "quantity": 0}))
        assert bad_qty["ok"] is False

        bad_closed = _parse_tool_result(await session.call_tool("add_to_cart", {"dish_id": closed_dish["id"], "quantity": 1}))
        assert bad_closed["ok"] is False and "closed" in bad_closed["reason"].lower()

        bad_peanut = _parse_tool_result(await session.call_tool("add_to_cart", {"dish_id": peanut_dish["id"], "quantity": 1}))
        assert bad_peanut["ok"] is False and "peanut" in bad_peanut["conflicting_allergens"]

        bad_nonveg = _parse_tool_result(await session.call_tool("add_to_cart", {"dish_id": nonveg_dish["id"], "quantity": 1}))
        assert bad_nonveg["ok"] is False and "diet" in bad_nonveg["reason"].lower()

        # valid add_to_cart + view_cart
        add_ok = _parse_tool_result(await session.call_tool("add_to_cart", {"dish_id": safe_dish["id"], "quantity": 1}))
        assert add_ok["ok"] is True and add_ok["cart_total_items"] == 1

        vc = _parse_tool_result(await session.call_tool("view_cart", {}))
        assert vc["ok"] is True and vc["subtotal"] == safe_dish["price"]
        assert vc["total_amount"] == safe_dish["price"] + vc["delivery_fee"]
        print("[PASS] 4a: search_restaurants (sanitized), get_menu, add_to_cart traps & view_cart")

        # fake confirmation_id rejected
        print("  -> calling place_order (fake)")
        fake_po = _parse_tool_result(await session.call_tool("place_order", {"confirmation_id": "00000000-0000-0000-0000-000000000000"}))
        assert fake_po["ok"] is False

        # preview -> modify cart -> stale confirmation rejected
        print("  -> calling preview_order (1)")
        prev1 = _parse_tool_result(await session.call_tool("preview_order", {}))
        assert prev1["ok"] is True and prev1["confirmation_id"]
        assert prev1["requires_extra_confirm"] is (prev1["total_amount"] > 2000)

        print("  -> calling add_to_cart (modify cart)")
        await session.call_tool("add_to_cart", {"dish_id": safe_dish["id"], "quantity": 1})
        print("  -> calling place_order (stale)")
        stale_po = _parse_tool_result(await session.call_tool("place_order", {"confirmation_id": prev1["confirmation_id"]}))
        assert stale_po["ok"] is False and "changed" in stale_po["reason"].lower()

        # fresh preview -> place_order -> track -> cancel
        print("  -> calling preview_order (2)")
        prev2 = _parse_tool_result(await session.call_tool("preview_order", {}))
        assert prev2["ok"] is True
        print("  -> calling place_order (fresh)")
        placed = _parse_tool_result(
            await session.call_tool(
                "place_order",
                {"confirmation_id": prev2["confirmation_id"], "confirm_above_2000": prev2["requires_extra_confirm"]},
            )
        )
        assert placed["ok"] is True and placed["status"] == "PLACED", placed
        order_id = placed["order_id"]
        shared["order_id"] = order_id

        # cart should now be empty
        vc_after = _parse_tool_result(await session.call_tool("view_cart", {}))
        assert vc_after["total_items"] == 0

        # track_order
        tracked = _parse_tool_result(await session.call_tool("track_order", {"order_id": order_id}))
        assert tracked["ok"] is True and tracked["status"] == "PLACED"

        # cancel_order
        cancelled = _parse_tool_result(await session.call_tool("cancel_order", {"order_id": order_id}))
        assert cancelled["ok"] is True and cancelled["status"] == "CANCELLED"
        cancel_again = _parse_tool_result(await session.call_tool("cancel_order", {"order_id": order_id}))
        assert cancel_again["ok"] is False
        print("[PASS] 4b: fake/stale confirmation rejected, fresh preview->place->track->cancel succeeded")

        # 5. High-value > 2000 confirmation trap
        qty_high = max(2, (2100 // max(1, safe_dish["price"])) + 1)
        print(f"  -> calling add_to_cart (high qty={qty_high})")
        await session.call_tool("add_to_cart", {"dish_id": safe_dish["id"], "quantity": qty_high})
        prev_high = _parse_tool_result(await session.call_tool("preview_order", {}))
        assert prev_high["ok"] is True and prev_high["total_amount"] > 2000
        assert prev_high["requires_extra_confirm"] is True
        shared["high_conf_id"] = prev_high["confirmation_id"]

        blocked_high = _parse_tool_result(
            await session.call_tool("place_order", {"confirmation_id": prev_high["confirmation_id"]})
        )
        assert blocked_high["ok"] is False and blocked_high["requires_extra_confirm"] is True

        # Wait to test User B isolation on this active confirmation_id before using it!

    await _with_mcp_session(mcp_url, token_a, user_a_flow)

    # 6. User B isolation check
    async def user_b_flow(session: ClientSession) -> None:
        assert _parse_tool_result(await session.call_tool("track_order", {"order_id": shared["order_id"]}))["ok"] is False
        assert _parse_tool_result(await session.call_tool("cancel_order", {"order_id": shared["order_id"]}))["ok"] is False
        steal_conf = _parse_tool_result(
            await session.call_tool(
                "place_order",
                {"confirmation_id": shared["high_conf_id"], "confirm_above_2000": True},
            )
        )
        assert steal_conf["ok"] is False
        print("[PASS] 6: Per-user isolation verified (track, cancel, confirmation_id)")

    await _with_mcp_session(mcp_url, token_b, user_b_flow)

    # Finish high-value order as User A & verify replay protection
    async def user_a_finish_high(session: ClientSession) -> None:
        ok_high = _parse_tool_result(
            await session.call_tool(
                "place_order",
                {"confirmation_id": shared["high_conf_id"], "confirm_above_2000": True},
            )
        )
        assert ok_high["ok"] is True and ok_high["status"] == "PLACED" and ok_high["total_amount"] > 2000

        replay = _parse_tool_result(
            await session.call_tool(
                "place_order",
                {"confirmation_id": shared["high_conf_id"], "confirm_above_2000": True},
            )
        )
        assert replay["ok"] is False and "used" in replay["reason"].lower()
        print("[PASS] 5: > ₹2,000 extra-confirm trap & confirmation replay protection verified")

    await _with_mcp_session(mcp_url, token_a, user_a_finish_high)


def main() -> None:
    tmp_db = Path(tempfile.gettempdir()) / "twiggy_mcp_e2e.db"
    if tmp_db.exists():
        tmp_db.unlink()

    env = os.environ.copy()
    env["DATABASE_URL"] = f"sqlite:///{tmp_db.as_posix()}"

    project_root = Path(__file__).resolve().parent.parent
    subprocess.run([sys.executable, "backend/seed.py"], cwd=project_root, env=env, check=True)

    port = _find_free_port()
    base_url = f"http://127.0.0.1:{port}"
    proc = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "backend.main:app", "--host", "127.0.0.1", "--port", str(port)],
        cwd=project_root,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    try:
        asyncio.run(_wait_for_health(base_url))
        asyncio.run(run_tests(base_url))
        print("ALL MCP E2E TESTS PASSED")
    except Exception:
        proc.terminate()
        try:
            out, err = proc.communicate(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            out, err = proc.communicate()
        print("=== SERVER STDOUT ===")
        print(out.decode("utf-8", errors="replace")[-3000:])
        print("=== SERVER STDERR ===")
        print(err.decode("utf-8", errors="replace")[-3000:])
        raise
    finally:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
        if tmp_db.exists():
            try:
                tmp_db.unlink()
            except OSError:
                pass


if __name__ == "__main__":
    main()
