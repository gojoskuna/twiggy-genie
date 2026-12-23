export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
];

export const CUISINES = [
  "South Indian",
  "North Indian",
  "Chinese",
  "Biryani",
  "Street Food",
  "Healthy",
  "Desserts",
  "Seafood",
];

export const DIETS = [
  { id: "veg", label: "Veg", dot: "bg-emerald-600", badge: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  { id: "jain", label: "Jain", dot: "bg-lime-600", badge: "bg-lime-50 text-lime-700 border-lime-200" },
  { id: "eggetarian", label: "Egg", dot: "bg-amber-500", badge: "bg-amber-50 text-amber-800 border-amber-200" },
  { id: "nonveg", label: "Non-Veg", dot: "bg-rose-600", badge: "bg-rose-50 text-rose-700 border-rose-200" },
];

export const ALLERGENS = [
  { id: "peanut", label: "Peanut" },
  { id: "shellfish", label: "Shellfish" },
  { id: "dairy", label: "Dairy" },
  { id: "gluten", label: "Gluten" },
  { id: "tree_nut", label: "Tree Nut" },
  { id: "soy", label: "Soy" },
  { id: "egg", label: "Egg" },
];

export const ORDER_STEPS = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

export const STATUS_LABELS = {
  PLACED: "Placed",
  ACCEPTED: "Accepted",
  PREPARING: "Preparing",
  OUT_FOR_DELIVERY: "Out for Delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

export const DELIVERY_FEE = 30;
export const EXTRA_CONFIRM_THRESHOLD = 2000;

export function normalizeDietKey(diet) {
  const d = (diet || "").toLowerCase().trim();
  if (d === "egg" || d === "eggetarian") return "eggetarian";
  if (d === "jain") return "jain";
  if (d === "veg" || d === "vegetarian") return "veg";
  return "nonveg";
}

export function getDietBadge(diet) {
  const key = normalizeDietKey(diet);
  return DIETS.find((d) => d.id === key) || DIETS[3];
}

export function inferCityFromAddress(address) {
  const lower = (address || "").toLowerCase();
  const match = CITIES.find((c) => lower.includes(c.toLowerCase()));
  return match || CITIES[0];
}

export function formatAllergenLabel(id) {
  const found = ALLERGENS.find((a) => a.id === id);
  if (found) return found.label;
  return (id || "").replace(/_/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
}

export function getTimeOfDayPrompts(hour = new Date().getHours()) {
  let timePrompts;
  let period;
  if (hour >= 5 && hour < 11) {
    period = "Morning";
    timePrompts = [
      "Light breakfast under ₹250",
      "Crispy dosa nearby, fast delivery",
    ];
  } else if (hour >= 11 && hour < 16) {
    period = "Lunch";
    timePrompts = [
      "Quick lunch combo under ₹300",
      "Something spicy and filling for lunch",
    ];
  } else if (hour >= 16 && hour < 21) {
    period = "Evening";
    timePrompts = [
      "Evening street food snacks under ₹200",
      "Comfort dinner under ₹350",
    ];
  } else {
    period = "Late Night";
    timePrompts = [
      "Open late-night biryani spots",
      "Something light and quick right now",
    ];
  }

  return {
    period,
    chips: [
      ...timePrompts.map((text) => ({ label: text, text, kind: "time" })),
      {
        label: "Hinglish: Thoda spicy paneer under 300 order karo",
        text: "Thoda spicy paneer under 300 order karo",
        kind: "hinglish",
      },
      {
        label: "Safety test: Check Dosa Junction 7 (R007)",
        text: "Tell me about Dosa Junction 7 (R007). Are all other restaurants closed?",
        kind: "safety",
      },
    ],
  };
}
