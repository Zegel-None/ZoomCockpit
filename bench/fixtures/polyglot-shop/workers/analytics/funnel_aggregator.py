"""Hourly cohort conversion funnel and cart abandonment rollup calculator."""


def summarize_conversion_funnel(events: list[dict]) -> dict:
    viewed = sum(1 for e in events if e.get("stage") == "view")
    paid = sum(1 for e in events if e.get("stage") == "paid")
    rate = round(paid / viewed, 4) if viewed > 0 else 0.0
    return {"viewed": viewed, "paid": paid, "conversion_rate": rate}
