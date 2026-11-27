"""Issuer BIN country vs. client geo-IP discrepancy weight table."""
HIGH_RISK_CORRIDORS = {("RU", "US"), ("NG", "GB"), ("VN", "DE")}


def check_bin_country_drift(ip_country: str, issuer_country: str) -> int:
    if not ip_country or not issuer_country or ip_country == issuer_country:
        return 0
    if (ip_country, issuer_country) in HIGH_RISK_CORRIDORS:
        return 65
    return 25
