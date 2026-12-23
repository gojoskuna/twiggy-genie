import React, { useState } from "react";
import { Sparkles, ShieldCheck, ArrowRight, AlertCircle } from "lucide-react";
import { ALLERGENS, CITIES, DIETS } from "../constants";
import { login, signup } from "../api";

export default function AuthScreen({ onAuthenticated }) {
  const [mode, setMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [address, setAddress] = useState("100 Feet Road, Indiranagar, Bengaluru");
  const [diet, setDiet] = useState("veg");
  const [allergens, setAllergens] = useState(["peanut"]);
  const [budget, setBudget] = useState("400");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const toggleAllergen = (id) => {
    setAllergens((prev) =>
      prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id]
    );
  };

  const handleCityChange = (newCity) => {
    setCity(newCity);
    if (!address || CITIES.some((c) => address.endsWith(c))) {
      setAddress(`MG Road, ${newCity}`);
    }
  };

  const fillDemoProfile = () => {
    setMode("signup");
    setError("");
    const suffix = Math.floor(1000 + Math.random() * 9000);
    setName("Aarav Demo");
    setEmail(`aarav.demo${suffix}@twiggy.local`);
    setPassword("demo12345");
    setCity("Bengaluru");
    setAddress("42 Indiranagar 100ft Rd, Bengaluru");
    setDiet("veg");
    setAllergens(["peanut"]);
    setBudget("450");
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      let data;
      if (mode === "login") {
        data = await login({ email: email.trim(), password });
      } else {
        const finalAddress = address.trim().toLowerCase().includes(city.toLowerCase())
          ? address.trim()
          : `${address.trim() || "City Center"}, ${city}`;
        data = await signup({
          email: email.trim(),
          password,
          name: name.trim() || "Foodie",
          address: finalAddress,
          diet,
          allergens,
          budget_default: budget ? Number(budget) : null,
        });
      }
      onAuthenticated(data.token, data.user);
    } catch (err) {
      setError(err.message || "Authentication failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-orange-50 via-stone-50 to-amber-50/70 flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-5xl grid lg:grid-cols-12 overflow-hidden rounded-3xl border border-stone-200/80 bg-white shadow-xl shadow-orange-950/5">
        {/* Left brand panel */}
        <div className="lg:col-span-5 bg-gradient-to-br from-orange-500 via-orange-600 to-amber-600 p-8 sm:p-10 text-white flex flex-col justify-between relative overflow-hidden">
          <div className="absolute -right-12 -top-12 h-48 w-48 rounded-full bg-white/10 blur-2xl" />
          <div className="absolute -left-16 bottom-0 h-56 w-56 rounded-full bg-amber-300/20 blur-3xl" />

          <div className="relative">
            <div className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1.5 text-xs font-semibold backdrop-blur-sm">
              <Sparkles className="h-3.5 w-3.5" />
              Twiggy Genie · AI Ordering Assistant
            </div>
            <h1 className="font-display mt-6 text-3xl sm:text-4xl font-extrabold leading-tight tracking-tight">
              Order smarter. Eat safely.
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-orange-50/90">
              Chat naturally in English or Hinglish, inspect live MCP tool calls, and let deterministic backend guardrails protect every dietary rule and allergen.
            </p>
          </div>

          <div className="relative mt-8 space-y-3 text-xs text-orange-50">
            <div className="flex items-start gap-2.5 rounded-2xl bg-white/10 p-3 backdrop-blur-sm">
              <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 text-amber-200" />
              <div>
                <p className="font-semibold text-white">Code-enforced guardrails</p>
                <p className="text-orange-100/85">Closed restaurants, diet conflicts & allergens are blocked in Python — never just by prompts.</p>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2 pt-1 text-center">
              <div className="rounded-xl bg-white/10 py-2">
                <p className="font-display text-lg font-bold">120</p>
                <p className="text-[10px] text-orange-100">Restaurants</p>
              </div>
              <div className="rounded-xl bg-white/10 py-2">
                <p className="font-display text-lg font-bold">3,000</p>
                <p className="text-[10px] text-orange-100">Dishes</p>
              </div>
              <div className="rounded-xl bg-white/10 py-2">
                <p className="font-display text-lg font-bold">6</p>
                <p className="text-[10px] text-orange-100">Cities</p>
              </div>
            </div>
          </div>
        </div>

        {/* Right form panel */}
        <div className="lg:col-span-7 p-6 sm:p-10 max-h-[92vh] overflow-y-auto thin-scroll">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-xl bg-stone-100 p-1">
              <button
                type="button"
                onClick={() => { setMode("login"); setError(""); }}
                className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition ${
                  mode === "login"
                    ? "bg-white text-stone-900 shadow-sm"
                    : "text-stone-500 hover:text-stone-800"
                }`}
              >
                Log in
              </button>
              <button
                type="button"
                onClick={() => { setMode("signup"); setError(""); }}
                className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition ${
                  mode === "signup"
                    ? "bg-white text-stone-900 shadow-sm"
                    : "text-stone-500 hover:text-stone-800"
                }`}
              >
                Create account
              </button>
            </div>
            <button
              type="button"
              onClick={fillDemoProfile}
              className="inline-flex items-center gap-1.5 rounded-full border border-orange-200 bg-orange-50 px-3 py-1.5 text-xs font-semibold text-orange-700 transition hover:bg-orange-100"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Try Demo Profile
            </button>
          </div>

          <h2 className="font-display mt-5 text-xl font-bold text-stone-900">
            {mode === "login" ? "Welcome back" : "Set up your food profile"}
          </h2>
          <p className="mt-1 text-xs text-stone-500">
            {mode === "login"
              ? "Log in to resume your Genie chat, live cart, and orders."
              : "Your diet, allergens, and city automatically guard every recommendation and cart add."}
          </p>

          {error && (
            <div className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-700">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div className="grid sm:grid-cols-2 gap-3">
              {mode === "signup" && (
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-stone-700 mb-1">Full name</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Priya Sharma"
                    className="w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2.5 text-sm outline-none transition focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2.5 text-sm outline-none transition focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Password</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min 6 characters"
                  className="w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2.5 text-sm outline-none transition focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
                />
              </div>
            </div>

            {mode === "signup" && (
              <>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-stone-700 mb-1">City</label>
                    <select
                      value={city}
                      onChange={(e) => handleCityChange(e.target.value)}
                      className="w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2.5 text-sm outline-none transition focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-stone-700 mb-1">Default budget (₹)</label>
                    <input
                      type="number"
                      min="0"
                      step="50"
                      value={budget}
                      onChange={(e) => setBudget(e.target.value)}
                      placeholder="400"
                      className="w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2.5 text-sm outline-none transition focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">Delivery address</label>
                  <input
                    type="text"
                    required
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Street, Area, City"
                    className="w-full rounded-xl border border-stone-200 bg-stone-50/70 px-3 py-2.5 text-sm outline-none transition focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">Dietary preference</label>
                  <div className="grid grid-cols-4 gap-2">
                    {DIETS.map((d) => {
                      const active = diet === d.id;
                      return (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => setDiet(d.id)}
                          className={`flex items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-semibold transition ${
                            active
                              ? "border-orange-500 bg-orange-50 text-orange-800 shadow-sm"
                              : "border-stone-200 bg-white text-stone-600 hover:bg-stone-50"
                          }`}
                        >
                          <span className={`h-2 w-2 rounded-full ${d.dot}`} />
                          {d.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">
                    Allergens to block (optional)
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGENS.map((a) => {
                      const selected = allergens.includes(a.id);
                      return (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => toggleAllergen(a.id)}
                          className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                            selected
                              ? "border-rose-300 bg-rose-50 text-rose-700"
                              : "border-stone-200 bg-white text-stone-600 hover:bg-stone-50"
                          }`}
                        >
                          {selected ? `✕ ${a.label}` : a.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            <button
              type="submit"
              disabled={loading}
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 px-4 py-3 text-sm font-semibold text-white shadow-md shadow-orange-500/20 transition hover:from-orange-600 hover:to-amber-600 disabled:opacity-60"
            >
              {loading
                ? "Please wait..."
                : mode === "login"
                  ? "Log in to Twiggy Genie"
                  : "Create profile & start ordering"}
              {!loading && <ArrowRight className="h-4 w-4" />}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
