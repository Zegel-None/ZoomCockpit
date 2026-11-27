"""Sliding-window card testing and high-frequency micro-charge anomaly detector."""
from .geo_mismatch import check_bin_country_drift

RECENT_SWIPES: dict[str, list[int]] = {}


def score_card_fingerprint(card_hash: str, amount_cents: int, ip_country: str = "US", bin_country: str = "US") -> dict:
    history = RECENT_SWIPES.setdefault(card_hash, [])
    history.append(amount_cents)
    rapid_micro = len(history) >= 4 and max(history[-4:]) <= 100
    drift_penalty = check_bin_country_drift(ip_country, bin_country)
    risk_points = (70 if rapid_micro else 10) + drift_penalty
    return {"score": risk_points, "blocked": risk_points >= 75}
