export const API_URL = (
  import.meta.env.VITE_API_URL || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

const TOKEN_KEY = "twiggy_genie_token";
const SESSION_KEY = "twiggy_genie_session_id";

export function getStoredToken() {
  return localStorage.getItem(TOKEN_KEY) || "";
}

export function setStoredToken(token) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export function getStoredSessionId() {
  let id = localStorage.getItem(SESSION_KEY);
  if (!id) {
    id = createNewSessionId();
  }
  return id;
}

export function createNewSessionId() {
  const id = `sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  localStorage.setItem(SESSION_KEY, id);
  return id;
}

async function apiFetch(path, { method = "GET", body, token, signal } = {}) {
  const authToken = token !== undefined ? token : getStoredToken();
  const headers = { "Content-Type": "application/json" };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  const resp = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });

  if (!resp.ok) {
    let message = `Request failed (${resp.status})`;
    try {
      const data = await resp.json();
      message = data.detail || data.reason || data.error || message;
    } catch {
      const text = await resp.text().catch(() => "");
      if (text) message = text;
    }
    const err = new Error(message);
    err.status = resp.status;
    throw err;
  }

  if (resp.status === 204) return null;
  return resp.json();
}

// Auth & Profile
export const signup = (payload) =>
  apiFetch("/api/auth/signup", { method: "POST", body: payload, token: "" });

export const login = (payload) =>
  apiFetch("/api/auth/login", { method: "POST", body: payload, token: "" });

export const getMe = (token) => apiFetch("/api/auth/me", { token });

export const updateProfile = (payload) =>
  apiFetch("/api/auth/profile", { method: "PUT", body: payload });

// Restaurants & Menu
export function getRestaurants(params = {}) {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "") {
      qs.set(k, String(v));
    }
  });
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiFetch(`/api/restaurants${suffix}`);
}

export function getMenu(restaurantId, params = {}) {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "") {
      qs.set(k, String(v));
    }
  });
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiFetch(`/api/restaurants/${encodeURIComponent(restaurantId)}/menu${suffix}`);
}

// Cart
export const getCart = () => apiFetch("/api/cart");

export const addCartItem = (dish_id, quantity = 1) =>
  apiFetch("/api/cart/items", { method: "POST", body: { dish_id, quantity } });

export const updateCartItem = (itemId, quantity) =>
  apiFetch(`/api/cart/items/${itemId}`, { method: "PATCH", body: { quantity } });

export const deleteCartItem = (itemId) =>
  apiFetch(`/api/cart/items/${itemId}`, { method: "DELETE" });

export const clearCart = () =>
  apiFetch("/api/cart/clear", { method: "POST" });

// Chat history
export const getChatHistory = (sessionId) =>
  apiFetch(`/api/chat/history?session_id=${encodeURIComponent(sessionId)}`);

// Orders
export const getOrders = () => apiFetch("/api/orders");

export const advanceOrder = (orderId) =>
  apiFetch(`/api/orders/${encodeURIComponent(orderId)}/advance`, { method: "POST" });

export const cancelOrder = (orderId) =>
  apiFetch(`/api/orders/${encodeURIComponent(orderId)}/cancel`, { method: "POST" });

// Generic Bearer-authenticated SSE stream parser using fetch + ReadableStream
async function consumeSSE(response, onEvent) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  const flushBlock = (block) => {
    const lines = block.split(/\r?\n/);
    let eventName = "message";
    const dataLines = [];
    for (const line of lines) {
      if (!line || line.startsWith(":")) continue;
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (!dataLines.length) return;
    const raw = dataLines.join("\n");
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      data = { raw };
    }
    onEvent(eventName, data);
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.search(/\r?\n\r?\n/)) !== -1) {
      const sepMatch = buffer.match(/\r?\n\r?\n/);
      const sepLen = sepMatch ? sepMatch[0].length : 2;
      const block = buffer.slice(0, idx);
      buffer = buffer.slice(idx + sepLen);
      if (block.trim()) flushBlock(block);
    }
  }
  if (buffer.trim()) flushBlock(buffer);
}

export async function streamChatSSE({ message, sessionId, onEvent, signal }) {
  const token = getStoredToken();
  const resp = await fetch(`${API_URL}/api/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ message, session_id: sessionId }),
    signal,
  });

  if (!resp.ok || !resp.body) {
    let detail = `Chat request failed (${resp.status})`;
    try {
      const data = await resp.json();
      detail = data.detail || detail;
    } catch {
      // ignore parse error
    }
    throw new Error(detail);
  }

  await consumeSSE(resp, onEvent);
}

export async function streamOrderStatusSSE({ orderId, onStatus, signal }) {
  const token = getStoredToken();
  const resp = await fetch(
    `${API_URL}/api/orders/${encodeURIComponent(orderId)}/stream`,
    {
      method: "GET",
      headers: {
        Accept: "text/event-stream",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      signal,
    }
  );
  if (!resp.ok || !resp.body) return;
  await consumeSSE(resp, (eventName, data) => {
    if (eventName === "status") onStatus(data);
  });
}
