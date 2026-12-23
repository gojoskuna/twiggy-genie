import React, { useEffect, useState } from "react";
import {
  Search,
  Star,
  Clock,
  ArrowLeft,
  Flame,
  Plus,
  AlertCircle,
  CheckCircle2,
  MapPin,
} from "lucide-react";
import { CITIES, CUISINES, formatAllergenLabel, getDietBadge, inferCityFromAddress } from "../constants";
import { getMenu, getRestaurants } from "../api";

function SpiceDots({ level }) {
  const count = Math.max(1, Math.min(5, Number(level) || 1));
  return (
    <span className="inline-flex items-center gap-0.5" title={`Spice level ${count}/5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Flame
          key={i}
          className={`h-3 w-3 ${
            i <= count ? "text-orange-500 fill-orange-500" : "text-stone-200"
          }`}
        />
      ))}
    </span>
  );
}

export default function BrowsePanel({ user, onAddDish }) {
  const [city, setCity] = useState(inferCityFromAddress(user?.address));
  const [cuisine, setCuisine] = useState("");
  const [query, setQuery] = useState("");
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [restaurants, setRestaurants] = useState([]);
  const [loadingList, setLoadingList] = useState(false);
  const [selectedRest, setSelectedRest] = useState(null);
  const [menu, setMenu] = useState([]);
  const [loadingMenu, setLoadingMenu] = useState(false);
  const [addingId, setAddingId] = useState(null);
  const [banner, setBanner] = useState(null); // { type: 'error' | 'ok', text }

  useEffect(() => {
    let active = true;
    setLoadingList(true);
    getRestaurants({
      city,
      cuisine: cuisine || undefined,
      q: query.trim() || undefined,
      only_open: onlyOpen,
    })
      .then((rows) => {
        if (active) setRestaurants(rows);
      })
      .catch((err) => {
        if (active) setBanner({ type: "error", text: err.message });
      })
      .finally(() => {
        if (active) setLoadingList(false);
      });
    return () => { active = false; };
  }, [city, cuisine, query, onlyOpen]);

  const openRestaurant = async (rest) => {
    setSelectedRest(rest);
    setBanner(null);
    setLoadingMenu(true);
    try {
      const dishes = await getMenu(rest.id);
      setMenu(dishes);
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setLoadingMenu(false);
    }
  };

  const handleAdd = async (dish) => {
    setAddingId(dish.id);
    setBanner(null);
    try {
      await onAddDish(dish.id, 1);
      setBanner({
        type: "ok",
        text: `Added ${dish.name} (₹${dish.price}) to your cart.`,
      });
    } catch (err) {
      setBanner({
        type: "error",
        text: err.message || "Blocked by backend guardrails.",
      });
    } finally {
      setAddingId(null);
    }
  };

  if (selectedRest) {
    return (
      <div className="flex h-full flex-col bg-stone-50/40">
        <div className="border-b border-stone-100 bg-white px-4 py-3">
          <button
            type="button"
            onClick={() => { setSelectedRest(null); setBanner(null); }}
            className="mb-2 inline-flex items-center gap-1 text-xs font-semibold text-orange-600 hover:text-orange-700"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to restaurants
          </button>
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-display text-base font-bold text-stone-900">
                  {selectedRest.name}
                </h2>
                <span className="font-mono text-[10px] text-stone-400">
                  {selectedRest.id}
                </span>
                {!selectedRest.is_open && (
                  <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                    CLOSED
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-stone-500">
                {selectedRest.cuisine} · {selectedRest.city} · {selectedRest.open_hours}
              </p>
              <p className="mt-1 text-xs text-stone-600">{selectedRest.description}</p>
            </div>
            <div className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-50 px-2 py-1 text-xs font-bold text-emerald-700 border border-emerald-200/70">
              <Star className="h-3.5 w-3.5 fill-emerald-600" />
              {selectedRest.rating}
            </div>
          </div>
        </div>

        {banner && (
          <div
            className={`mx-4 mt-3 flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs ${
              banner.type === "error"
                ? "border-rose-200 bg-rose-50 text-rose-800"
                : "border-emerald-200 bg-emerald-50 text-emerald-800"
            }`}
          >
            {banner.type === "error" ? (
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600" />
            )}
            <span className="flex-1 font-medium">{banner.text}</span>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5 thin-scroll">
          {loadingMenu ? (
            <div className="py-12 text-center text-xs text-stone-400">Loading menu...</div>
          ) : (
            menu.map((dish) => {
              const diet = getDietBadge(dish.veg_type);
              const allergens = dish.allergens || [];
              return (
                <div
                  key={dish.id}
                  className="flex items-start justify-between gap-3 rounded-2xl border border-stone-200/80 bg-white p-3.5 shadow-2xs transition hover:border-orange-200"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${diet.badge}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${diet.dot}`} />
                        {diet.label}
                      </span>
                      {dish.jain_friendly && (
                        <span className="rounded-full border border-lime-200 bg-lime-50 px-2 py-0.5 text-[10px] font-semibold text-lime-700">
                          Jain
                        </span>
                      )}
                      <SpiceDots level={dish.spice_level} />
                    </div>
                    <h3 className="mt-1.5 text-sm font-semibold text-stone-900">
                      {dish.name}
                    </h3>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-500">
                      <span className="font-bold text-stone-900">₹{dish.price}</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {dish.prep_minutes}m prep
                      </span>
                      <span className="inline-flex items-center gap-0.5">
                        <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                        {dish.rating}
                      </span>
                    </div>
                    {allergens.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {allergens.map((a) => (
                          <span
                            key={a}
                            className="rounded-md bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-700 border border-rose-200/70"
                          >
                            Contains {formatAllergenLabel(a)}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => handleAdd(dish)}
                    disabled={addingId === dish.id}
                    className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-orange-300 bg-orange-50 px-3 py-2 text-xs font-bold text-orange-700 transition hover:bg-orange-500 hover:text-white disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {addingId === dish.id ? "..." : "Add"}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-stone-50/40">
      {/* Filters */}
      <div className="border-b border-stone-100 bg-white p-3.5 space-y-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-stone-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search restaurants or cuisines..."
            className="w-full rounded-xl border border-stone-200 bg-stone-50 py-2 pl-9 pr-3 text-xs outline-none transition focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2 py-1">
            <MapPin className="h-3 w-3 text-orange-500" />
            <select
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="bg-transparent text-xs font-medium text-stone-700 outline-none"
            >
              {CITIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <select
            value={cuisine}
            onChange={(e) => setCuisine(e.target.value)}
            className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 text-xs font-medium text-stone-700 outline-none"
          >
            <option value="">All cuisines</option>
            {CUISINES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <label className="ml-auto inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-stone-600">
            <input
              type="checkbox"
              checked={onlyOpen}
              onChange={(e) => setOnlyOpen(e.target.checked)}
              className="rounded border-stone-300 accent-orange-500"
            />
            Open only
          </label>
        </div>
      </div>

      {/* Restaurant list */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5 thin-scroll">
        {loadingList ? (
          <div className="py-12 text-center text-xs text-stone-400">Loading restaurants...</div>
        ) : restaurants.length === 0 ? (
          <div className="py-12 text-center text-xs text-stone-400">
            No restaurants match your filters.
          </div>
        ) : (
          restaurants.map((rest) => (
            <button
              key={rest.id}
              type="button"
              onClick={() => openRestaurant(rest)}
              className="w-full rounded-2xl border border-stone-200/80 bg-white p-3.5 text-left shadow-2xs transition hover:border-orange-300 hover:shadow-sm"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="text-sm font-bold text-stone-900">{rest.name}</h3>
                    <span className="font-mono text-[10px] text-stone-400">{rest.id}</span>
                    {!rest.is_open && (
                      <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                        CLOSED
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-stone-500">
                    {rest.cuisine} · {"₹".repeat(rest.price_band || 1)} · {rest.open_hours}
                  </p>
                  <p className="mt-1 line-clamp-1 text-[11px] text-stone-400">
                    {rest.description}
                  </p>
                </div>
                <span className="inline-flex shrink-0 items-center gap-0.5 rounded-lg bg-emerald-50 px-1.5 py-0.5 text-xs font-bold text-emerald-700">
                  <Star className="h-3 w-3 fill-emerald-600" />
                  {rest.rating}
                </span>
              </div>
            </button>
          ))
        )}
      </div>
    </div>
  );
}
