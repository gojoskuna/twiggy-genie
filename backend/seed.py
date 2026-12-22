"""Idempotent database seed script for Twiggy Genie restaurants and dishes."""

from __future__ import annotations

import json
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BACKEND_DIR.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from backend.database import SessionLocal, init_db
from backend.models import Dish, Restaurant

DATA_DIR = PROJECT_ROOT / "data"


def seed_database(data_dir: Path = DATA_DIR) -> tuple[int, int]:
    """Load restaurants.json and dishes.json idempotently into the database."""
    init_db()

    restaurants_path = data_dir / "restaurants.json"
    dishes_path = data_dir / "dishes.json"

    with restaurants_path.open("r", encoding="utf-8") as f:
        restaurants_data = json.load(f)
    with dishes_path.open("r", encoding="utf-8") as f:
        dishes_data = json.load(f)

    db = SessionLocal()
    try:
        for row in restaurants_data:
            db.merge(
                Restaurant(
                    id=row["id"],
                    name=row["name"],
                    city=row["city"],
                    cuisine=row["cuisine"],
                    description=row.get("description", ""),
                    lat=float(row["lat"]),
                    lng=float(row["lng"]),
                    rating=float(row["rating"]),
                    open_hours=row.get("open_hours", ""),
                    is_open=bool(row.get("is_open", True)),
                    price_band=int(row["price_band"]),
                )
            )
        db.flush()

        for row in dishes_data:
            db.merge(
                Dish(
                    id=row["id"],
                    restaurant_id=row["restaurant_id"],
                    name=row["name"],
                    veg_type=row["veg_type"],
                    jain_friendly=bool(row.get("jain_friendly", False)),
                    spice_level=int(row["spice_level"]),
                    allergens=list(row.get("allergens") or []),
                    price=int(row["price"]),
                    prep_minutes=int(row["prep_minutes"]),
                    rating=float(row["rating"]),
                )
            )

        db.commit()

        restaurant_count = db.query(Restaurant).count()
        dish_count = db.query(Dish).count()
        return restaurant_count, dish_count
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


if __name__ == "__main__":
    restaurants_total, dishes_total = seed_database()
    print(f"Seed complete: {restaurants_total} restaurants, {dishes_total} dishes.")
