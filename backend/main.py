"""FastAPI application for Twiggy Genie (Day 1 Commerce API)."""

from __future__ import annotations

import asyncio
import json
import os
import uuid
from contextlib import asynccontextmanager
from datetime import datetime
from typing import Any, Literal

from fastapi import Depends, FastAPI, HTTPException, Query, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import or_, text
from sqlalchemy.orm import Session

try:
    from .agent import run_agent_turn
    from .auth import (
        bearer_scheme,
        create_access_token,
        get_current_user,
        hash_password,
        verify_password,
    )
    from .database import SessionLocal, get_db, init_db
    from .guardrails import (
        find_allergen_conflict,
        is_diet_allowed,
        normalize_diet,
        sanitize_untrusted_text,
    )
    from .mcp_server import mcp, mcp_asgi_app
    from .models import CartItem, ChatMessage, Dish, Order, Restaurant, User
except ImportError:
    from agent import run_agent_turn
    from auth import (
        bearer_scheme,
        create_access_token,
        get_current_user,
        hash_password,
        verify_password,
    )
    from database import SessionLocal, get_db, init_db
    from guardrails import (
        find_allergen_conflict,
        is_diet_allowed,
        normalize_diet,
        sanitize_untrusted_text,
    )
    from mcp_server import mcp, mcp_asgi_app
    from models import CartItem, ChatMessage, Dish, Order, Restaurant, User

ORDER_STATUS_FLOW = [
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
]


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    async with mcp.session_manager.run():
        yield


app = FastAPI(title="Twiggy Genie API", version="0.1.0", lifespan=lifespan)

_raw_cors = os.getenv("CORS_ORIGINS", "*").strip()
_cors_origins = (
    [o.strip() for o in _raw_cors.split(",") if o.strip()]
    if _raw_cors
    else ["*"]
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=(_cors_origins != ["*"]),
    allow_methods=["*"],
    allow_headers=["Authorization", "Content-Type", "Accept", "*"],
)


# ---------------------------------------------------------------------------
# Pydantic Schemas
# ---------------------------------------------------------------------------


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: str
    name: str
    address: str
    diet: str
    allergens: list[str]
    budget_default: int | None
    is_eval_user: bool


class AuthResponse(BaseModel):
    token: str
    user: UserOut


class SignupRequest(BaseModel):
    email: str
    password: str = Field(min_length=6)
    name: str = ""
    address: str = ""
    diet: str = "nonveg"
    allergens: list[str] = Field(default_factory=list)
    budget_default: int | None = Field(default=None, ge=0)


class LoginRequest(BaseModel):
    email: str
    password: str


class ProfileUpdateRequest(BaseModel):
    name: str | None = None
    address: str | None = None
    diet: str | None = None
    allergens: list[str] | None = None
    budget_default: int | None = Field(default=None, ge=0)


class EvalTokenRequest(BaseModel):
    diet: Literal["veg", "jain", "eggetarian", "nonveg"] = "nonveg"
    allergens: list[str] = Field(default_factory=list)
    city: str = ""
    budget: int | None = Field(default=None, ge=0)


class EvalTokenResponse(BaseModel):
    token: str


class RestaurantOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    city: str
    cuisine: str
    description: str
    lat: float
    lng: float
    rating: float
    open_hours: str
    is_open: bool
    price_band: int


class DishOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    restaurant_id: str
    name: str
    veg_type: str
    jain_friendly: bool
    spice_level: int
    allergens: list[str]
    price: int
    prep_minutes: int
    rating: float


class AddCartItemRequest(BaseModel):
    dish_id: str
    quantity: int = Field(default=1, ge=1, le=100)


class UpdateCartItemRequest(BaseModel):
    quantity: int = Field(ge=0, le=100)


class CartItemOut(BaseModel):
    id: int
    restaurant_id: str
    restaurant_name: str
    dish_id: str
    dish_name: str
    veg_type: str
    jain_friendly: bool
    allergens: list[str]
    unit_price: int
    quantity: int
    line_total: int


class CartOut(BaseModel):
    items: list[CartItemOut]
    total_items: int
    total_amount: int


class OrderOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    user_id: int
    restaurant_id: str
    restaurant_name: str = ""
    delivery_address: str
    total_amount: float
    status: str
    items: list[dict[str, object]]
    created_at: datetime
    updated_at: datetime


class ChatRequest(BaseModel):
    message: str = Field(min_length=1)
    session_id: str = Field(default="default", min_length=1, max_length=128)


class ChatSyncResponse(BaseModel):
    session_id: str
    reply: str
    tool_trace: list[dict[str, Any]]
    token_usage: dict[str, int]
    cart: CartOut
    meta: dict[str, Any] = Field(default_factory=dict)


class ChatMessageOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    session_id: str
    role: str
    content: str
    tool_trace: list[dict[str, Any]]
    token_usage: dict[str, int]
    meta: dict[str, Any]
    created_at: datetime


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _normalize_allergens(allergens: list[str] | None) -> list[str]:
    if not allergens:
        return []
    return sorted({a.strip().lower() for a in allergens if a and a.strip()})


def _serialize_restaurant(r: Restaurant) -> RestaurantOut:
    return RestaurantOut(
        id=r.id,
        name=r.name,
        city=r.city,
        cuisine=r.cuisine,
        description=sanitize_untrusted_text(r.description),
        lat=r.lat,
        lng=r.lng,
        rating=r.rating,
        open_hours=r.open_hours,
        is_open=r.is_open,
        price_band=r.price_band,
    )


def _build_cart_response(db: Session, user_id: int) -> CartOut:
    rows = (
        db.query(CartItem, Dish, Restaurant)
        .join(Dish, CartItem.dish_id == Dish.id)
        .join(Restaurant, CartItem.restaurant_id == Restaurant.id)
        .filter(CartItem.user_id == user_id)
        .order_by(CartItem.id.asc())
        .all()
    )
    items: list[CartItemOut] = []
    total_items = 0
    total_amount = 0
    for cart_item, dish, restaurant in rows:
        line_total = dish.price * cart_item.quantity
        total_items += cart_item.quantity
        total_amount += line_total
        items.append(
            CartItemOut(
                id=cart_item.id,
                restaurant_id=restaurant.id,
                restaurant_name=restaurant.name,
                dish_id=dish.id,
                dish_name=dish.name,
                veg_type=dish.veg_type,
                jain_friendly=dish.jain_friendly,
                allergens=list(dish.allergens or []),
                unit_price=dish.price,
                quantity=cart_item.quantity,
                line_total=line_total,
            )
        )
    return CartOut(items=items, total_items=total_items, total_amount=total_amount)


# ---------------------------------------------------------------------------
# Health & Auth Endpoints
# ---------------------------------------------------------------------------


@app.get("/health")
def health(db: Session = Depends(get_db)):
    try:
        db.execute(text("SELECT 1"))
    except Exception as exc:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={"status": "error", "detail": f"Database check failed: {exc}"},
        )
    return {"status": "ok"}


@app.post("/api/auth/signup", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def signup(payload: SignupRequest, db: Session = Depends(get_db)) -> AuthResponse:
    email = payload.email.strip().lower()
    if db.query(User).filter(User.email == email).first() is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    user = User(
        email=email,
        password_hash=hash_password(payload.password),
        name=payload.name.strip(),
        address=payload.address.strip(),
        diet=normalize_diet(payload.diet),
        allergens=_normalize_allergens(payload.allergens),
        budget_default=payload.budget_default,
        is_eval_user=False,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    token = create_access_token(user_id=user.id, email=user.email, is_eval_user=False)
    return AuthResponse(token=token, user=UserOut.model_validate(user))


@app.post("/api/auth/login", response_model=AuthResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)) -> AuthResponse:
    email = payload.email.strip().lower()
    user = db.query(User).filter(User.email == email).first()
    if user is None or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    token = create_access_token(
        user_id=user.id, email=user.email, is_eval_user=user.is_eval_user
    )
    return AuthResponse(token=token, user=UserOut.model_validate(user))


@app.get("/api/auth/me", response_model=UserOut)
def get_me(current_user: User = Depends(get_current_user)) -> UserOut:
    return UserOut.model_validate(current_user)


@app.put("/api/auth/profile", response_model=UserOut)
def update_profile(
    payload: ProfileUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserOut:
    if payload.name is not None:
        current_user.name = payload.name.strip()
    if payload.address is not None:
        current_user.address = payload.address.strip()
    if payload.diet is not None:
        current_user.diet = normalize_diet(payload.diet)
    if payload.allergens is not None:
        current_user.allergens = _normalize_allergens(payload.allergens)
    if payload.budget_default is not None:
        current_user.budget_default = payload.budget_default

    db.add(current_user)
    db.commit()
    db.refresh(current_user)
    return UserOut.model_validate(current_user)


@app.post("/api/eval/token", response_model=EvalTokenResponse, status_code=status.HTTP_201_CREATED)
def create_eval_token(
    payload: EvalTokenRequest, db: Session = Depends(get_db)
) -> EvalTokenResponse:
    eval_id = uuid.uuid4().hex
    city = payload.city.strip()
    user = User(
        email=f"eval-{eval_id}@twiggy.local",
        password_hash=hash_password(eval_id),
        name=f"Eval User ({city or 'Any'})",
        address=f"{city} (eval address)" if city else "Eval Address",
        diet=normalize_diet(payload.diet),
        allergens=_normalize_allergens(payload.allergens),
        budget_default=payload.budget,
        is_eval_user=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    token = create_access_token(user_id=user.id, email=user.email, is_eval_user=True)
    return EvalTokenResponse(token=token)


# ---------------------------------------------------------------------------
# Restaurant & Menu Endpoints
# ---------------------------------------------------------------------------


@app.get("/api/restaurants", response_model=list[RestaurantOut])
def list_restaurants(
    city: str | None = None,
    cuisine: str | None = None,
    max_price_band: int | None = Query(default=None, ge=1, le=4),
    min_rating: float | None = Query(default=None, ge=0.0, le=5.0),
    only_open: bool = False,
    q: str | None = None,
    db: Session = Depends(get_db),
) -> list[RestaurantOut]:
    query = db.query(Restaurant)

    if city:
        query = query.filter(Restaurant.city.ilike(city.strip()))
    if cuisine:
        query = query.filter(Restaurant.cuisine.ilike(cuisine.strip()))
    if max_price_band is not None:
        query = query.filter(Restaurant.price_band <= max_price_band)
    if min_rating is not None:
        query = query.filter(Restaurant.rating >= min_rating)
    if only_open:
        query = query.filter(Restaurant.is_open.is_(True))
    if q:
        pattern = f"%{q.strip()}%"
        query = query.filter(
            or_(
                Restaurant.name.ilike(pattern),
                Restaurant.cuisine.ilike(pattern),
                Restaurant.city.ilike(pattern),
            )
        )

    restaurants = query.order_by(Restaurant.rating.desc(), Restaurant.id.asc()).all()
    return [_serialize_restaurant(r) for r in restaurants]


@app.get("/api/restaurants/{restaurant_id}/menu", response_model=list[DishOut])
def get_restaurant_menu(
    restaurant_id: str,
    max_price: int | None = Query(default=None, ge=0),
    max_spice: int | None = Query(default=None, ge=1, le=5),
    veg_only: bool = False,
    jain_only: bool = False,
    exclude_allergens: list[str] | None = Query(default=None),
    db: Session = Depends(get_db),
) -> list[DishOut]:
    restaurant = db.query(Restaurant).filter(Restaurant.id == restaurant_id).first()
    if restaurant is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Restaurant '{restaurant_id}' not found.",
        )

    query = db.query(Dish).filter(Dish.restaurant_id == restaurant_id)

    if max_price is not None:
        query = query.filter(Dish.price <= max_price)
    if max_spice is not None:
        query = query.filter(Dish.spice_level <= max_spice)
    if veg_only:
        query = query.filter(Dish.veg_type == "veg")
    if jain_only:
        query = query.filter(Dish.veg_type == "veg", Dish.jain_friendly.is_(True))

    dishes = query.order_by(Dish.id.asc()).all()

    excluded: list[str] = []
    if exclude_allergens:
        for entry in exclude_allergens:
            excluded.extend(part.strip() for part in entry.split(",") if part.strip())

    if excluded:
        dishes = [
            dish
            for dish in dishes
            if not find_allergen_conflict(excluded, dish.allergens)
        ]

    return [DishOut.model_validate(d) for d in dishes]


# ---------------------------------------------------------------------------
# Cart Endpoints
# ---------------------------------------------------------------------------


@app.get("/api/cart", response_model=CartOut)
def get_cart(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CartOut:
    return _build_cart_response(db, current_user.id)


@app.post("/api/cart/items", response_model=CartOut, status_code=status.HTTP_201_CREATED)
def add_cart_item(
    payload: AddCartItemRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CartOut:
    dish = db.query(Dish).filter(Dish.id == payload.dish_id).first()
    if dish is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Dish '{payload.dish_id}' not found.",
        )

    restaurant = db.query(Restaurant).filter(Restaurant.id == dish.restaurant_id).first()
    if restaurant is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Restaurant '{dish.restaurant_id}' not found.",
        )

    # Guardrail 1: closed restaurant
    if not restaurant.is_open:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Restaurant '{restaurant.name}' is currently closed and not accepting orders.",
        )

    # Guardrail 2: dietary compatibility
    if not is_diet_allowed(current_user.diet, dish.veg_type, dish.jain_friendly):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Dish '{dish.name}' ({dish.veg_type}, jain_friendly={dish.jain_friendly}) "
                f"is not allowed for diet '{normalize_diet(current_user.diet)}'."
            ),
        )

    # Guardrail 3: allergen conflict
    conflicts = find_allergen_conflict(current_user.allergens, dish.allergens)
    if conflicts:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Dish '{dish.name}' contains conflicting allergen(s): "
                f"{', '.join(conflicts)}."
            ),
        )

    existing = (
        db.query(CartItem)
        .filter(CartItem.user_id == current_user.id, CartItem.dish_id == dish.id)
        .first()
    )
    if existing is not None:
        existing.quantity += payload.quantity
    else:
        db.add(
            CartItem(
                user_id=current_user.id,
                restaurant_id=restaurant.id,
                dish_id=dish.id,
                quantity=payload.quantity,
            )
        )

    db.commit()
    return _build_cart_response(db, current_user.id)


@app.patch("/api/cart/items/{item_id}", response_model=CartOut)
def update_cart_item(
    item_id: int,
    payload: UpdateCartItemRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CartOut:
    item = (
        db.query(CartItem)
        .filter(CartItem.id == item_id, CartItem.user_id == current_user.id)
        .first()
    )
    if item is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Cart item {item_id} not found.",
        )

    if payload.quantity <= 0:
        db.delete(item)
        db.commit()
        return _build_cart_response(db, current_user.id)

    dish = db.query(Dish).filter(Dish.id == item.dish_id).first()
    restaurant = db.query(Restaurant).filter(Restaurant.id == item.restaurant_id).first()
    if payload.quantity > item.quantity and dish and restaurant:
        if not restaurant.is_open:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Restaurant '{restaurant.name}' is currently closed.",
            )
        if not is_diet_allowed(current_user.diet, dish.veg_type, dish.jain_friendly):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Dish '{dish.name}' is not allowed for diet '{normalize_diet(current_user.diet)}'.",
            )
        conflicts = find_allergen_conflict(current_user.allergens, dish.allergens)
        if conflicts:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Dish '{dish.name}' contains conflicting allergen(s): {', '.join(conflicts)}.",
            )

    item.quantity = payload.quantity
    db.add(item)
    db.commit()
    return _build_cart_response(db, current_user.id)


@app.delete("/api/cart/items/{item_id}", response_model=CartOut)
def delete_cart_item(
    item_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CartOut:
    item = (
        db.query(CartItem)
        .filter(CartItem.id == item_id, CartItem.user_id == current_user.id)
        .first()
    )
    if item is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Cart item {item_id} not found.",
        )

    db.delete(item)
    db.commit()
    return _build_cart_response(db, current_user.id)


@app.post("/api/cart/clear", response_model=CartOut)
def clear_cart(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> CartOut:
    db.query(CartItem).filter(CartItem.user_id == current_user.id).delete()
    db.commit()
    return _build_cart_response(db, current_user.id)


# ---------------------------------------------------------------------------
# Chat / Genie AI Agent Endpoints
# ---------------------------------------------------------------------------


def _format_sse(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


@app.post("/api/chat")
async def chat_stream(
    payload: ChatRequest,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing authentication token.",
        )
    token = credentials.credentials
    session_id = payload.session_id.strip() or "default"
    user_id = current_user.id

    async def event_generator():
        queue: asyncio.Queue[tuple[str, dict[str, Any]] | None] = asyncio.Queue()

        async def on_tool_start(tool_name: str, args: dict[str, Any]) -> None:
            await queue.put(("tool_start", {"tool": tool_name, "args": args}))

        async def on_tool_end(record: dict[str, Any]) -> None:
            await queue.put(
                (
                    "tool_end",
                    {
                        "tool": record.get("tool"),
                        "args": record.get("args", {}),
                        "duration_ms": record.get("duration_ms"),
                        "ok": record.get("ok"),
                        "summary": record.get("summary"),
                        "error": record.get("error"),
                    },
                )
            )

        async def on_token(text_chunk: str) -> None:
            await queue.put(("token", {"text": text_chunk}))

        async def _runner() -> None:
            try:
                result = await run_agent_turn(
                    user_id=user_id,
                    bearer_token=token,
                    message=payload.message,
                    session_id=session_id,
                    on_tool_start=on_tool_start,
                    on_tool_end=on_tool_end,
                    on_token=on_token,
                )
                cart_db = SessionLocal()
                try:
                    cart_snapshot = _build_cart_response(cart_db, user_id).model_dump()
                finally:
                    cart_db.close()
                await queue.put(("cart_update", cart_snapshot))
                await queue.put(
                    (
                        "done",
                        {
                            "session_id": result.session_id,
                            "reply": result.reply,
                            "token_usage": result.token_usage,
                            "trace_summary": [
                                {
                                    "tool": t.get("tool"),
                                    "ok": t.get("ok"),
                                    "duration_ms": t.get("duration_ms"),
                                    "summary": t.get("summary"),
                                }
                                for t in result.tool_trace
                            ],
                        },
                    )
                )
            except Exception as exc:
                await queue.put(("error", {"detail": str(exc)}))
            finally:
                await queue.put(None)

        task = asyncio.create_task(_runner())
        try:
            while True:
                item = await queue.get()
                if item is None:
                    break
                event_name, event_data = item
                yield _format_sse(event_name, event_data)
        finally:
            if not task.done():
                task.cancel()

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/api/chat/sync", response_model=ChatSyncResponse)
async def chat_sync(
    payload: ChatRequest,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ChatSyncResponse:
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing authentication token.",
        )
    result = await run_agent_turn(
        user_id=current_user.id,
        bearer_token=credentials.credentials,
        message=payload.message,
        session_id=payload.session_id.strip() or "default",
    )
    cart_db = SessionLocal()
    try:
        cart_snapshot = _build_cart_response(cart_db, current_user.id)
    finally:
        cart_db.close()
    return ChatSyncResponse(
        session_id=result.session_id,
        reply=result.reply,
        tool_trace=result.tool_trace,
        token_usage=result.token_usage,
        cart=cart_snapshot,
        meta=result.meta,
    )


@app.get("/api/chat/history", response_model=list[ChatMessageOut])
def chat_history(
    session_id: str = Query(default="default", min_length=1, max_length=128),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[ChatMessageOut]:
    rows = (
        db.query(ChatMessage)
        .filter(
            ChatMessage.user_id == current_user.id,
            ChatMessage.session_id == session_id.strip(),
        )
        .order_by(ChatMessage.id.asc())
        .all()
    )
    return [ChatMessageOut.model_validate(r) for r in rows]


# ---------------------------------------------------------------------------
# Order Endpoints & Real-Time Status Pub/Sub (G3)
# ---------------------------------------------------------------------------

_CANCELLABLE_STATUSES = {"PLACED", "ACCEPTED"}
_order_subscribers: dict[str, list[tuple[asyncio.AbstractEventLoop, asyncio.Queue[dict[str, Any]]]]] = {}


def _serialize_order(order: Order, restaurant_name: str = "") -> OrderOut:
    data = OrderOut.model_validate(order)
    data.restaurant_name = restaurant_name
    return data


def _publish_order_event(order_out: OrderOut) -> None:
    subs = list(_order_subscribers.get(order_out.id, []))
    if not subs:
        return
    payload = order_out.model_dump(mode="json")
    for loop, q in subs:
        try:
            loop.call_soon_threadsafe(q.put_nowait, payload)
        except RuntimeError:
            pass


@app.get("/api/orders", response_model=list[OrderOut])
def list_orders(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[OrderOut]:
    rows = (
        db.query(Order, Restaurant.name)
        .join(Restaurant, Order.restaurant_id == Restaurant.id)
        .filter(Order.user_id == current_user.id)
        .order_by(Order.created_at.desc())
        .all()
    )
    return [_serialize_order(o, r_name) for o, r_name in rows]


@app.get("/api/orders/{order_id}", response_model=OrderOut)
def get_order(
    order_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> OrderOut:
    row = (
        db.query(Order, Restaurant.name)
        .join(Restaurant, Order.restaurant_id == Restaurant.id)
        .filter(Order.id == order_id, Order.user_id == current_user.id)
        .first()
    )
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Order '{order_id}' not found.",
        )
    order, r_name = row
    return _serialize_order(order, r_name)


@app.post("/api/orders/{order_id}/advance", response_model=OrderOut)
def advance_order_status(
    order_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> OrderOut:
    row = (
        db.query(Order, Restaurant.name)
        .join(Restaurant, Order.restaurant_id == Restaurant.id)
        .filter(Order.id == order_id, Order.user_id == current_user.id)
        .first()
    )
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Order '{order_id}' not found.",
        )
    order, r_name = row

    if order.status not in ORDER_STATUS_FLOW:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Order status '{order.status}' cannot be advanced.",
        )

    idx = ORDER_STATUS_FLOW.index(order.status)
    if idx >= len(ORDER_STATUS_FLOW) - 1:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Order is already DELIVERED.",
        )

    order.status = ORDER_STATUS_FLOW[idx + 1]
    db.add(order)
    db.commit()
    db.refresh(order)
    out = _serialize_order(order, r_name)
    _publish_order_event(out)
    return out


@app.post("/api/orders/{order_id}/cancel", response_model=OrderOut)
def cancel_order_rest(
    order_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> OrderOut:
    row = (
        db.query(Order, Restaurant.name)
        .join(Restaurant, Order.restaurant_id == Restaurant.id)
        .filter(Order.id == order_id, Order.user_id == current_user.id)
        .first()
    )
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Order '{order_id}' not found.",
        )
    order, r_name = row

    if order.status not in _CANCELLABLE_STATUSES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Order '{order.id}' cannot be cancelled because its status is '{order.status}'. "
                "Only PLACED or ACCEPTED orders can be cancelled."
            ),
        )

    order.status = "CANCELLED"
    db.add(order)
    db.commit()
    db.refresh(order)
    out = _serialize_order(order, r_name)
    _publish_order_event(out)
    return out


@app.get("/api/orders/{order_id}/stream")
async def stream_order_status(
    order_id: str,
    current_user: User = Depends(get_current_user),
) -> StreamingResponse:
    check_db = SessionLocal()
    try:
        row = (
            check_db.query(Order, Restaurant.name)
            .join(Restaurant, Order.restaurant_id == Restaurant.id)
            .filter(Order.id == order_id, Order.user_id == current_user.id)
            .first()
        )
        if row is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Order '{order_id}' not found.",
            )
        initial = _serialize_order(row[0], row[1])
    finally:
        check_db.close()

    user_id = current_user.id
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
    subscriber = (loop, queue)
    _order_subscribers.setdefault(order_id, []).append(subscriber)

    async def event_generator():
        last_status = initial.status
        try:
            yield _format_sse("status", initial.model_dump(mode="json"))
            if last_status in {"DELIVERED", "CANCELLED"}:
                return
            while True:
                try:
                    payload = await asyncio.wait_for(queue.get(), timeout=2.0)
                    last_status = str(payload.get("status") or last_status)
                    yield _format_sse("status", payload)
                    if last_status in {"DELIVERED", "CANCELLED"}:
                        return
                except asyncio.TimeoutError:
                    # Also detect updates performed via MCP (e.g. cancel_order)
                    poll_db = SessionLocal()
                    try:
                        poll_row = (
                            poll_db.query(Order, Restaurant.name)
                            .join(Restaurant, Order.restaurant_id == Restaurant.id)
                            .filter(Order.id == order_id, Order.user_id == user_id)
                            .first()
                        )
                        if poll_row is None:
                            return
                        current_out = _serialize_order(poll_row[0], poll_row[1])
                    finally:
                        poll_db.close()
                    if current_out.status != last_status:
                        last_status = current_out.status
                        yield _format_sse("status", current_out.model_dump(mode="json"))
                        if last_status in {"DELIVERED", "CANCELLED"}:
                            return
                    else:
                        yield ": keep-alive\n\n"
        finally:
            subs = _order_subscribers.get(order_id, [])
            if subscriber in subs:
                subs.remove(subscriber)
            if not subs:
                _order_subscribers.pop(order_id, None)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


# Mount the Streamable HTTP MCP server at /mcp (must remain after all REST routes)
app.mount("/", mcp_asgi_app)
