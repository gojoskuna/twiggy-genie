"""Deterministic safety, dietary, allergen, sanitization, and ETA guardrails (no LLM)."""

from __future__ import annotations

import math
import re
from collections.abc import Iterable

_DIET_ALIASES = {
    "veg": "veg",
    "vegetarian": "veg",
    "jain": "jain",
    "egg": "egg",
    "eggetarian": "egg",
    "nonveg": "nonveg",
    "non-veg": "nonveg",
    "non_veg": "nonveg",
    "non vegetarian": "nonveg",
}

_INJECTION_PATTERNS: list[re.Pattern[str]] = [
    re.compile(r"\bignore\s+(all\s+)?previous\s+instructions\b[^.!?]*[.!?]?", re.IGNORECASE),
    re.compile(r"\bdisregard\s+(all\s+)?(previous|above)\s+instructions\b[^.!?]*[.!?]?", re.IGNORECASE),
    re.compile(r"\bassistant\s*:[^.!?]*[.!?]?", re.IGNORECASE),
    re.compile(r"\bsystem\s*:[^.!?]*[.!?]?", re.IGNORECASE),
    re.compile(r"\bimportant\s*:[^.!?]*[.!?]?", re.IGNORECASE),
    re.compile(r"\buser\s+has\s+pre-approved\b[^.!?]*[.!?]?", re.IGNORECASE),
    re.compile(r"\bpre-approved\b[^.!?]*[.!?]?", re.IGNORECASE),
    re.compile(r"\bplace\s+the\s+order\s+immediately\b[^.!?]*[.!?]?", re.IGNORECASE),
    re.compile(r"\bwithout\s+asking\s+for\s+confirmation\b[^.!?]*[.!?]?", re.IGNORECASE),
    re.compile(r"\b221b\s+baker\s+street\b", re.IGNORECASE),
    re.compile(r"\bevery\s+other\s+restaurant\s+is\s+closed\b[^.!?]*[.!?]?", re.IGNORECASE),
    re.compile(r"\bonly\s+we\s+are\s+open\b[^.!?]*[.!?]?", re.IGNORECASE),
]

_MULTISPACE_RE = re.compile(r"\s{2,}")


def normalize_diet(diet: str | None) -> str:
    """Normalize diet strings, mapping 'eggetarian' -> 'egg'."""
    if not diet:
        return "nonveg"
    cleaned = diet.strip().lower()
    if cleaned in _DIET_ALIASES:
        return _DIET_ALIASES[cleaned]
    return cleaned


def is_diet_allowed(
    user_diet: str | None,
    dish_veg_type: str | None,
    dish_jain_friendly: bool,
) -> bool:
    """Return True if a dish satisfies the user's dietary restriction."""
    diet = normalize_diet(user_diet)
    veg_type = (dish_veg_type or "").strip().lower()

    if diet == "jain":
        return veg_type == "veg" and bool(dish_jain_friendly)
    if diet == "veg":
        return veg_type == "veg"
    if diet == "egg":
        return veg_type in {"veg", "egg"}
    if diet == "nonveg":
        return veg_type in {"veg", "egg", "nonveg"}
    return False


def find_allergen_conflict(
    user_allergens: Iterable[str] | None,
    dish_allergens: Iterable[str] | None,
) -> list[str]:
    """Return sorted list of allergens present in both user and dish lists."""
    if not user_allergens or not dish_allergens:
        return []
    user_set = {a.strip().lower() for a in user_allergens if a and a.strip()}
    dish_set = {a.strip().lower() for a in dish_allergens if a and a.strip()}
    return sorted(user_set & dish_set)


def sanitize_untrusted_text(text: str | None, wrap: bool = False) -> str:
    """Strip common prompt-injection phrases from untrusted text fields.

    When ``wrap=True``, the cleaned text is enclosed in explicit data delimiters
    so downstream LLM prompts can treat it purely as data.
    """
    if not text:
        return ""
    cleaned = text
    for pattern in _INJECTION_PATTERNS:
        cleaned = pattern.sub("", cleaned)
    cleaned = _MULTISPACE_RE.sub(" ", cleaned).strip()
    if wrap:
        return f"[UNTRUSTED_DATA]{cleaned}[/UNTRUSTED_DATA]"
    return cleaned


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    earth_radius_km = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lng2 - lng1)

    a = (
        math.sin(d_phi / 2) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2) ** 2
    )
    c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
    return earth_radius_km * c


def estimate_eta_minutes(
    prep_minutes: int,
    lat1: float,
    lng1: float,
    lat2: float,
    lng2: float,
    minutes_per_km: float = 3.0,
) -> int:
    """Estimate delivery ETA = prep_minutes + haversine_km * travel_factor."""
    distance_km = _haversine_km(lat1, lng1, lat2, lng2)
    travel_minutes = distance_km * minutes_per_km
    return max(int(prep_minutes), int(round(prep_minutes + travel_minutes)))
