import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Sparkles,
  Store,
  Package,
  ShoppingBag,
  MessageSquare,
  User as UserIcon,
  ShieldCheck,
  MapPin,
} from "lucide-react";
import {
  addCartItem,
  advanceOrder,
  cancelOrder,
  clearCart,
  createNewSessionId,
  getCart,
  getChatHistory,
  getMe,
  getOrders,
  getStoredSessionId,
  getStoredToken,
  setStoredToken,
  streamChatSSE,
  streamOrderStatusSSE,
  updateCartItem,
} from "./api";
import { formatAllergenLabel, getDietBadge, inferCityFromAddress } from "./constants";
import AuthScreen from "./components/AuthScreen";
import ProfileModal from "./components/ProfileModal";
import ChatPanel from "./components/ChatPanel";
import CartPanel from "./components/CartPanel";
import BrowsePanel from "./components/BrowsePanel";
import OrdersPanel from "./components/OrdersPanel";

export default function App() {
  const [authChecking, setAuthChecking] = useState(true);
  const [user, setUser] = useState(null);
  const [showProfile, setShowProfile] = useState(false);

  const [sessionId, setSessionId] = useState(() => getStoredSessionId());
  const [messages, setMessages] = useState([]);
  const [chatStreaming, setChatStreaming] = useState(false);

  const [cart, setCart] = useState({ items: [], total_items: 0, total_amount: 0 });
  const [busyItemId, setBusyItemId] = useState(null);
  const [clearingCart, setClearingCart] = useState(false);

  const [orders, setOrders] = useState([]);
  const [ordersLoading, setOrdersLoading] = useState(false);

  // Desktop left panel tab: "browse" | "orders"
  const [sideTab, setSideTab] = useState("browse");
  // Mobile active tab: "chat" | "browse" | "orders" | "cart"
  const [mobileTab, setMobileTab] = useState("chat");

  const orderStreamsRef = useRef(new Map());
  const seenOrderStatusesRef = useRef(new Map());

  const loadWorkspaceData = useCallback(async (activeSessionId) => {
    setOrdersLoading(true);
    try {
      const [cartData, orderList, history] = await Promise.all([
        getCart().catch(() => ({ items: [], total_items: 0, total_amount: 0 })),
        getOrders().catch(() => []),
        getChatHistory(activeSessionId).catch(() => []),
      ]);
      setCart(cartData);
      setOrders(orderList);
      orderList.forEach((o) => {
        seenOrderStatusesRef.current.set(o.id, o.status);
      });
      setMessages(
        history.map((h) => ({
          id: `hist-${h.id}`,
          role: h.role,
          content: h.content,
          tool_trace: h.tool_trace || [],
          token_usage: h.token_usage || {},
        }))
      );
    } finally {
      setOrdersLoading(false);
    }
  }, []);

  // Validate stored JWT on boot
  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setAuthChecking(false);
      return;
    }
    getMe(token)
      .then((me) => {
        setUser(me);
        return loadWorkspaceData(getStoredSessionId());
      })
      .catch(() => {
        setStoredToken("");
        setUser(null);
      })
      .finally(() => setAuthChecking(false));
  }, [loadWorkspaceData]);

  // G3: Subscribe to real-time SSE status updates for active orders
  useEffect(() => {
    if (!user) {
      orderStreamsRef.current.forEach((ctrl) => ctrl.abort());
      orderStreamsRef.current.clear();
      return;
    }

    const activeIds = new Set(
      orders
        .filter((o) => o.status !== "DELIVERED" && o.status !== "CANCELLED")
        .map((o) => o.id)
    );

    // Cancel finished streams
    for (const [oid, ctrl] of orderStreamsRef.current.entries()) {
      if (!activeIds.has(oid)) {
        ctrl.abort();
        orderStreamsRef.current.delete(oid);
      }
    }

    // Open streams for new active orders
    activeIds.forEach((orderId) => {
      if (orderStreamsRef.current.has(orderId)) return;
      const ctrl = new AbortController();
      orderStreamsRef.current.set(orderId, ctrl);

      streamOrderStatusSSE({
        orderId,
        signal: ctrl.signal,
        onStatus: (updatedOrder) => {
          setOrders((prev) =>
            prev.map((o) => (o.id === updatedOrder.id ? { ...o, ...updatedOrder } : o))
          );
          const prevStatus = seenOrderStatusesRef.current.get(updatedOrder.id);
          if (prevStatus && prevStatus !== updatedOrder.status) {
            setMessages((prev) => [
              ...prev,
              {
                id: `ord-${updatedOrder.id}-${updatedOrder.status}-${Date.now()}`,
                role: "order_update",
                order: updatedOrder,
              },
            ]);
          }
          seenOrderStatusesRef.current.set(updatedOrder.id, updatedOrder.status);
          if (
            updatedOrder.status === "DELIVERED" ||
            updatedOrder.status === "CANCELLED"
          ) {
            orderStreamsRef.current.delete(orderId);
          }
        },
      }).catch(() => {
        orderStreamsRef.current.delete(orderId);
      });
    });
  }, [orders, user]);

  useEffect(() => {
    const streams = orderStreamsRef.current;
    return () => {
      streams.forEach((ctrl) => ctrl.abort());
      streams.clear();
    };
  }, []);

  const refreshOrders = useCallback(async () => {
    setOrdersLoading(true);
    try {
      const list = await getOrders();
      setOrders(list);
      list.forEach((o) => {
        if (!seenOrderStatusesRef.current.has(o.id)) {
          seenOrderStatusesRef.current.set(o.id, o.status);
        }
      });
    } finally {
      setOrdersLoading(false);
    }
  }, []);

  const handleAuthenticated = async (token, profile) => {
    setStoredToken(token);
    setUser(profile);
    const freshSession = createNewSessionId();
    setSessionId(freshSession);
    seenOrderStatusesRef.current.clear();
    await loadWorkspaceData(freshSession);
  };

  const handleLogout = () => {
    orderStreamsRef.current.forEach((ctrl) => ctrl.abort());
    orderStreamsRef.current.clear();
    seenOrderStatusesRef.current.clear();
    setStoredToken("");
    setUser(null);
    setMessages([]);
    setOrders([]);
    setCart({ items: [], total_items: 0, total_amount: 0 });
    setShowProfile(false);
  };

  const handleNewChat = () => {
    const next = createNewSessionId();
    setSessionId(next);
    setMessages([]);
  };

  const handleSendMessage = useCallback(
    async (text) => {
      if (chatStreaming || !text.trim()) return;
      const userMsgId = `u-${Date.now()}`;
      const assistantMsgId = `a-${Date.now() + 1}`;
      let orderWasPlaced = false;

      setMessages((prev) => [
        ...prev,
        { id: userMsgId, role: "user", content: text },
        {
          id: assistantMsgId,
          role: "assistant",
          content: "",
          tool_trace: [],
          token_usage: {},
          streaming: true,
        },
      ]);
      setChatStreaming(true);

      const updateAssistant = (updater) => {
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantMsgId ? updater(m) : m))
        );
      };

      try {
        await streamChatSSE({
          message: text,
          sessionId,
          onEvent: (eventName, data) => {
            if (eventName === "tool_start") {
              updateAssistant((m) => ({
                ...m,
                tool_trace: [
                  ...(m.tool_trace || []),
                  {
                    tool: data.tool,
                    args: data.args || {},
                    status: "running",
                  },
                ],
              }));
            } else if (eventName === "tool_end") {
              if (data.tool === "place_order" && data.ok) {
                orderWasPlaced = true;
              }
              updateAssistant((m) => {
                const trace = [...(m.tool_trace || [])];
                let idx = -1;
                for (let i = trace.length - 1; i >= 0; i -= 1) {
                  if (trace[i].tool === data.tool && trace[i].status === "running") {
                    idx = i;
                    break;
                  }
                }
                const finalized = {
                  tool: data.tool,
                  args: data.args || (idx >= 0 ? trace[idx].args : {}),
                  duration_ms: data.duration_ms,
                  ok: data.ok,
                  summary: data.summary,
                  error: data.error,
                  status: "done",
                };
                if (idx >= 0) {
                  trace[idx] = finalized;
                } else {
                  trace.push(finalized);
                }
                return { ...m, tool_trace: trace };
              });
            } else if (eventName === "token") {
              updateAssistant((m) => ({
                ...m,
                content: `${m.content || ""}${data.text || ""}`,
              }));
            } else if (eventName === "cart_update") {
              setCart(data);
            } else if (eventName === "done") {
              updateAssistant((m) => ({
                ...m,
                content: data.reply || m.content,
                token_usage: data.token_usage || {},
                streaming: false,
              }));
            } else if (eventName === "error") {
              updateAssistant((m) => ({
                ...m,
                content: m.content || `Sorry, something went wrong: ${data.detail || "unknown error"}`,
                streaming: false,
              }));
            }
          },
        });
      } catch (err) {
        updateAssistant((m) => ({
          ...m,
          content: `Sorry, I couldn't reach Genie: ${err.message}`,
          streaming: false,
        }));
      } finally {
        updateAssistant((m) => ({ ...m, streaming: false }));
        setChatStreaming(false);
        if (orderWasPlaced) {
          refreshOrders();
        }
      }
    },
    [chatStreaming, refreshOrders, sessionId]
  );

  const handleAddDish = async (dishId, quantity = 1) => {
    const updated = await addCartItem(dishId, quantity);
    setCart(updated);
  };

  const handleUpdateCartQuantity = async (itemId, nextQty) => {
    setBusyItemId(itemId);
    try {
      const updated = await updateCartItem(itemId, nextQty);
      setCart(updated);
    } finally {
      setBusyItemId(null);
    }
  };

  const handleClearCart = async () => {
    setClearingCart(true);
    try {
      const updated = await clearCart();
      setCart(updated);
    } finally {
      setClearingCart(false);
    }
  };

  const handleAdvanceOrder = async (orderId) => {
    const updated = await advanceOrder(orderId);
    setOrders((prev) => prev.map((o) => (o.id === orderId ? updated : o)));
    const prevStatus = seenOrderStatusesRef.current.get(orderId);
    if (prevStatus !== updated.status) {
      seenOrderStatusesRef.current.set(orderId, updated.status);
      setMessages((prev) => [
        ...prev,
        {
          id: `ord-${updated.id}-${updated.status}-${Date.now()}`,
          role: "order_update",
          order: updated,
        },
      ]);
    }
  };

  const handleCancelOrder = async (orderId) => {
    const updated = await cancelOrder(orderId);
    setOrders((prev) => prev.map((o) => (o.id === orderId ? updated : o)));
    const prevStatus = seenOrderStatusesRef.current.get(orderId);
    if (prevStatus !== updated.status) {
      seenOrderStatusesRef.current.set(orderId, updated.status);
      setMessages((prev) => [
        ...prev,
        {
          id: `ord-${updated.id}-${updated.status}-${Date.now()}`,
          role: "order_update",
          order: updated,
        },
      ]);
    }
  };

  const activeOrdersCount = useMemo(
    () => orders.filter((o) => o.status !== "DELIVERED" && o.status !== "CANCELLED").length,
    [orders]
  );

  if (authChecking) {
    return (
      <div className="flex h-screen items-center justify-center bg-stone-50">
        <div className="flex items-center gap-2 text-sm font-semibold text-stone-500">
          <Sparkles className="h-5 w-5 text-orange-500 animate-pulse" />
          Loading Twiggy Genie...
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onAuthenticated={handleAuthenticated} />;
  }

  const dietBadge = getDietBadge(user.diet);
  const userCity = inferCityFromAddress(user.address);

  return (
    <div className="flex h-screen flex-col bg-stone-100/80 overflow-hidden">
      {/* Top Bar */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-stone-200 bg-white px-4 shadow-2xs z-20">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-orange-500 to-amber-500 text-white shadow-sm">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="flex items-baseline gap-2 truncate">
            <span className="font-display text-base font-extrabold tracking-tight text-stone-900">
              Twiggy <span className="text-orange-500">Genie</span>
            </span>
            <span className="hidden sm:inline-flex items-center gap-1 rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-600">
              <MapPin className="h-3 w-3 text-orange-500" />
              {userCity}
            </span>
          </div>
        </div>

        {/* Active guardrail badges at a glance */}
        <div className="hidden md:flex items-center gap-1.5 overflow-x-auto">
          <span
            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${dietBadge.badge}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${dietBadge.dot}`} />
            {dietBadge.label}
          </span>
          {(user.allergens || []).map((a) => (
            <span
              key={a}
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700"
            >
              No {formatAllergenLabel(a)}
            </span>
          ))}
          {user.budget_default != null && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
              Budget ₹{user.budget_default}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setShowProfile(true)}
          className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs font-semibold text-stone-700 transition hover:border-orange-200 hover:bg-orange-50 hover:text-orange-800"
        >
          <UserIcon className="h-3.5 w-3.5 text-orange-500" />
          <span className="max-w-[90px] truncate hidden sm:inline">
            {user.name || "Profile"}
          </span>
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
        </button>
      </header>

      {/* Mobile Tab Navigation */}
      <nav className="flex lg:hidden shrink-0 border-b border-stone-200 bg-white">
        {[
          { id: "chat", label: "Genie", icon: MessageSquare },
          { id: "browse", label: "Menu", icon: Store },
          { id: "orders", label: "Orders", icon: Package, badge: activeOrdersCount },
          { id: "cart", label: "Cart", icon: ShoppingBag, badge: cart?.total_items || 0 },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = mobileTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMobileTab(tab.id)}
              className={`relative flex flex-1 items-center justify-center gap-1.5 py-2.5 text-xs font-semibold transition ${
                active
                  ? "text-orange-600 border-b-2 border-orange-500 bg-orange-50/40"
                  : "text-stone-500 hover:text-stone-800"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
              {tab.badge > 0 && (
                <span className="rounded-full bg-orange-500 px-1.5 py-0.2 text-[9px] font-bold text-white">
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Desktop 3-Panel Layout / Mobile Single-Tab View */}
      <main className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 lg:gap-3 lg:p-3 overflow-hidden">
        {/* Left Panel: Browse Restaurants & Orders */}
        <section
          className={`lg:col-span-4 min-h-0 flex-col overflow-hidden bg-white lg:rounded-2xl lg:border lg:border-stone-200/90 lg:shadow-xs ${
            mobileTab === "browse" || mobileTab === "orders" ? "flex" : "hidden lg:flex"
          }`}
        >
          <div className="hidden lg:flex shrink-0 border-b border-stone-100 bg-stone-50/60 p-1.5 gap-1">
            <button
              type="button"
              onClick={() => setSideTab("browse")}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition ${
                sideTab === "browse"
                  ? "bg-white text-stone-900 shadow-xs border border-stone-200/60"
                  : "text-stone-500 hover:text-stone-800"
              }`}
            >
              <Store className="h-3.5 w-3.5 text-orange-500" />
              Restaurants &amp; Menu
            </button>
            <button
              type="button"
              onClick={() => { setSideTab("orders"); refreshOrders(); }}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition ${
                sideTab === "orders"
                  ? "bg-white text-stone-900 shadow-xs border border-stone-200/60"
                  : "text-stone-500 hover:text-stone-800"
              }`}
            >
              <Package className="h-3.5 w-3.5 text-orange-500" />
              Orders
              {activeOrdersCount > 0 && (
                <span className="rounded-full bg-orange-500 px-1.5 text-[10px] font-bold text-white">
                  {activeOrdersCount}
                </span>
              )}
            </button>
          </div>
          <div className="flex-1 min-h-0">
            {(mobileTab === "orders" || (mobileTab !== "browse" && sideTab === "orders")) ? (
              <OrdersPanel
                orders={orders}
                loading={ordersLoading}
                onRefresh={refreshOrders}
                onAdvance={handleAdvanceOrder}
                onCancel={handleCancelOrder}
              />
            ) : (
              <BrowsePanel user={user} onAddDish={handleAddDish} />
            )}
          </div>
        </section>

        {/* Center Panel: Genie AI Chat */}
        <section
          className={`lg:col-span-5 min-h-0 flex-col overflow-hidden bg-white lg:rounded-2xl lg:border lg:border-stone-200/90 lg:shadow-xs ${
            mobileTab === "chat" ? "flex" : "hidden lg:flex"
          }`}
        >
          <ChatPanel
            messages={messages}
            streaming={chatStreaming}
            onSendMessage={handleSendMessage}
            onNewChat={handleNewChat}
            sessionId={sessionId}
            user={user}
          />
        </section>

        {/* Right Panel: Live Cart */}
        <section
          className={`lg:col-span-3 min-h-0 flex-col overflow-hidden bg-white lg:rounded-2xl lg:border lg:border-stone-200/90 lg:shadow-xs ${
            mobileTab === "cart" ? "flex" : "hidden lg:flex"
          }`}
        >
          <CartPanel
            cart={cart}
            userBudget={user?.budget_default ?? null}
            busyItemId={busyItemId}
            clearing={clearingCart}
            onUpdateQuantity={handleUpdateCartQuantity}
            onClearCart={handleClearCart}
            onPreviewInChat={() => {
              setMobileTab("chat");
              handleSendMessage("Please preview my current cart order for confirmation.");
            }}
            chatStreaming={chatStreaming}
          />
        </section>
      </main>

      {showProfile && (
        <ProfileModal
          user={user}
          onClose={() => setShowProfile(false)}
          onUpdated={(updated) => setUser(updated)}
          onLogout={handleLogout}
        />
      )}
    </div>
  );
}
