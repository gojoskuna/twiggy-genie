import React, { useState } from "react";
import {
  Package,
  FastForward,
  XCircle,
  CheckCircle2,
  MapPin,
  RefreshCw,
} from "lucide-react";
import { ORDER_STEPS, STATUS_LABELS } from "../constants";

export default function OrdersPanel({
  orders,
  loading,
  onRefresh,
  onAdvance,
  onCancel,
}) {
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState("");

  const handleAction = async (fn, orderId) => {
    setBusyId(orderId);
    setError("");
    try {
      await fn(orderId);
    } catch (err) {
      setError(err.message || "Action failed.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex h-full flex-col bg-stone-50/40">
      <div className="flex items-center justify-between border-b border-stone-100 bg-white px-4 py-3">
        <div className="flex items-center gap-2">
          <Package className="h-4 w-4 text-orange-500" />
          <h2 className="font-display text-sm font-bold text-stone-900">
            Orders ({orders.length})
          </h2>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 text-[11px] font-semibold text-stone-600 transition hover:bg-orange-50 hover:text-orange-700"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="mx-3.5 mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {error}
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-3.5 space-y-3 thin-scroll">
        {orders.length === 0 ? (
          <div className="py-12 text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-stone-100 text-stone-400">
              <Package className="h-6 w-6" />
            </div>
            <p className="text-sm font-semibold text-stone-700">No orders yet</p>
            <p className="mt-1 text-xs text-stone-400">
              Confirm an order with Genie to track it live here.
            </p>
          </div>
        ) : (
          orders.map((order) => {
            const isCancelled = order.status === "CANCELLED";
            const isDelivered = order.status === "DELIVERED";
            const canCancel = order.status === "PLACED" || order.status === "ACCEPTED";
            const currentIdx = ORDER_STEPS.indexOf(order.status);

            return (
              <div
                key={order.id}
                className="rounded-2xl border border-stone-200/80 bg-white p-4 shadow-2xs space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="truncate text-sm font-bold text-stone-900">
                        {order.restaurant_name || order.restaurant_id}
                      </h3>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          isCancelled
                            ? "bg-rose-100 text-rose-700"
                            : isDelivered
                              ? "bg-emerald-100 text-emerald-700"
                              : "bg-orange-100 text-orange-700"
                        }`}
                      >
                        {STATUS_LABELS[order.status] || order.status}
                      </span>
                    </div>
                    <p className="mt-0.5 font-mono text-[10px] text-stone-400">
                      #{order.id.slice(0, 8)} · ₹{order.total_amount}
                    </p>
                  </div>
                </div>

                {/* Stepper */}
                {isCancelled ? (
                  <div className="flex items-center gap-2 rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                    <XCircle className="h-4 w-4 shrink-0" />
                    This order was cancelled.
                  </div>
                ) : (
                  <div className="grid grid-cols-5 gap-1 pt-1">
                    {ORDER_STEPS.map((step, idx) => {
                      const done = idx <= currentIdx;
                      const active = idx === currentIdx && !isDelivered;
                      return (
                        <div key={step} className="text-center">
                          <div
                            className={`mx-auto mb-1 flex h-5 w-5 items-center justify-center rounded-full text-[9px] font-bold transition ${
                              done
                                ? active
                                  ? "bg-orange-500 text-white ring-4 ring-orange-100"
                                  : "bg-emerald-500 text-white"
                                : "bg-stone-100 text-stone-400"
                            }`}
                          >
                            {done && !active ? (
                              <CheckCircle2 className="h-3 w-3" />
                            ) : (
                              idx + 1
                            )}
                          </div>
                          <p
                            className={`text-[9px] leading-tight font-medium ${
                              done ? "text-stone-800" : "text-stone-400"
                            }`}
                          >
                            {STATUS_LABELS[step].replace("Out for ", "")}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Items & address */}
                <div className="rounded-xl bg-stone-50 p-2.5 text-[11px] text-stone-600 space-y-1">
                  {(order.items || []).map((it, idx) => (
                    <div key={idx} className="flex justify-between gap-2">
                      <span className="truncate">
                        {it.quantity || it.qty || 1}× {it.dish_name || it.dish_id}
                      </span>
                      <span className="shrink-0 font-medium text-stone-800">
                        ₹{it.line_total || it.price || 0}
                      </span>
                    </div>
                  ))}
                  <div className="flex items-center gap-1 pt-1 border-t border-stone-200/70 text-[10px] text-stone-500">
                    <MapPin className="h-3 w-3 shrink-0" />
                    <span className="truncate">{order.delivery_address}</span>
                  </div>
                </div>

                {/* Controls */}
                {!isCancelled && !isDelivered && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyId === order.id}
                      onClick={() => handleAction(onAdvance, order.id)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-orange-500 px-3 py-2 text-xs font-semibold text-white transition hover:bg-orange-600 disabled:opacity-50"
                    >
                      <FastForward className="h-3.5 w-3.5" />
                      Simulate Next Status
                    </button>
                    {canCancel && (
                      <button
                        type="button"
                        disabled={busyId === order.id}
                        onClick={() => handleAction(onCancel, order.id)}
                        className="inline-flex items-center justify-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
