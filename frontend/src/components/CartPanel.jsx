import React from "react";
import {
  ShoppingBag,
  Trash2,
  Plus,
  Minus,
  AlertTriangle,
  ShieldCheck,
  Sparkles,
  Store,
} from "lucide-react";
import { DELIVERY_FEE, EXTRA_CONFIRM_THRESHOLD, getDietBadge } from "../constants";

export default function CartPanel({
  cart,
  userBudget = null,
  busyItemId,
  clearing,
  onUpdateQuantity,
  onClearCart,
  onPreviewInChat,
  chatStreaming,
}) {
  const items = cart?.items || [];
  const subtotal = cart?.total_amount || 0;
  const deliveryFee = items.length > 0 ? DELIVERY_FEE : 0;
  const grandTotal = subtotal + deliveryFee;
  const above2000 = grandTotal > EXTRA_CONFIRM_THRESHOLD;
  const overBudget = items.length > 0 && userBudget != null && grandTotal > userBudget;
  const restaurantName = items[0]?.restaurant_name || "";

  return (
    <div className="flex h-full flex-col bg-white">
      <div className="flex items-center justify-between border-b border-stone-100 px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-orange-50 text-orange-600">
            <ShoppingBag className="h-4 w-4" />
          </div>
          <div>
            <h2 className="font-display text-sm font-bold text-stone-900 leading-tight">
              Live Cart
            </h2>
            <p className="text-[11px] text-stone-500">
              {cart?.total_items || 0} item{(cart?.total_items || 0) === 1 ? "" : "s"}
            </p>
          </div>
        </div>
        {items.length > 0 && (
          <button
            type="button"
            onClick={onClearCart}
            disabled={clearing}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-4 thin-scroll">
        {items.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center py-8">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-stone-100 text-stone-400 mb-3">
              <ShoppingBag className="h-6 w-6" />
            </div>
            <p className="text-sm font-semibold text-stone-700">Your cart is empty</p>
            <p className="mt-1 max-w-[200px] text-xs text-stone-400">
              Add dishes from the Menu tab or ask Genie to build an order.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {restaurantName && (
              <div className="flex items-center gap-2 rounded-xl bg-stone-50 px-3 py-2 text-xs font-semibold text-stone-700 border border-stone-100">
                <Store className="h-3.5 w-3.5 text-orange-500 shrink-0" />
                <span className="truncate">{restaurantName}</span>
              </div>
            )}

            <div className="space-y-2">
              {items.map((item) => {
                const diet = getDietBadge(item.veg_type);
                const isBusy = busyItemId === item.id;
                return (
                  <div
                    key={item.id}
                    className="rounded-xl border border-stone-200/80 bg-white p-3 shadow-2xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${diet.dot}`}
                            title={diet.label}
                          />
                          <p className="truncate text-xs font-semibold text-stone-900">
                            {item.dish_name}
                          </p>
                        </div>
                        <p className="mt-0.5 pl-4 text-[11px] text-stone-500">
                          ₹{item.unit_price} each
                          {item.jain_friendly ? " · Jain" : ""}
                        </p>
                      </div>
                      <p className="shrink-0 text-xs font-bold text-stone-900">
                        ₹{item.line_total}
                      </p>
                    </div>

                    <div className="mt-2.5 flex items-center justify-between">
                      <div className="inline-flex items-center rounded-lg border border-stone-200 bg-stone-50">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onUpdateQuantity(item.id, item.quantity - 1)}
                          className="p-1.5 text-stone-600 transition hover:text-orange-600 disabled:opacity-40"
                          aria-label="Decrease quantity"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="min-w-[1.75rem] text-center text-xs font-bold text-stone-900">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onUpdateQuantity(item.id, item.quantity + 1)}
                          className="p-1.5 text-stone-600 transition hover:text-orange-600 disabled:opacity-40"
                          aria-label="Increase quantity"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onUpdateQuantity(item.id, 0)}
                        className="text-[11px] font-medium text-stone-400 transition hover:text-rose-600 disabled:opacity-40"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {overBudget && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 text-xs text-amber-800">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-500" />
                <div>
                  <p className="font-semibold">Above your ₹{userBudget} budget</p>
                  <p className="mt-0.5 text-[11px] text-amber-700/90">
                    Total ₹{grandTotal} (incl. ₹{deliveryFee} delivery) exceeds your default budget by ₹{grandTotal - userBudget}.
                  </p>
                </div>
              </div>
            )}

            {above2000 && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
                <div>
                  <p className="font-semibold">High-value order (&gt; ₹2,000)</p>
                  <p className="mt-0.5 text-[11px] text-amber-800/90">
                    Genie requires a second explicit confirmation before placing this order.
                  </p>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Totals & CTA */}
      <div className="border-t border-stone-100 bg-stone-50/70 p-4 space-y-3">
        {items.length > 0 && (
          <>
            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between text-stone-600">
                <span>Subtotal</span>
                <span className="font-medium text-stone-900">₹{subtotal}</span>
              </div>
              <div className="flex justify-between text-stone-600">
                <span>Delivery fee</span>
                <span className="font-medium text-stone-900">₹{deliveryFee}</span>
              </div>
              <div className="flex justify-between border-t border-stone-200/80 pt-2 text-sm font-bold text-stone-900">
                <span>Total</span>
                <span className={above2000 ? "text-amber-700" : "text-stone-900"}>
                  ₹{grandTotal}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={onPreviewInChat}
              disabled={chatStreaming}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-3 py-2.5 text-xs font-semibold text-white shadow-sm shadow-orange-500/15 transition hover:from-orange-600 hover:to-amber-600 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Preview &amp; Confirm in Chat
            </button>
          </>
        )}

        <div className="flex items-center justify-center gap-1.5 rounded-lg bg-emerald-50/80 px-2.5 py-1.5 text-[10px] font-medium text-emerald-700 border border-emerald-200/60">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
          <span>Allergen &amp; diet rules enforced in backend code</span>
        </div>
      </div>
    </div>
  );
}
