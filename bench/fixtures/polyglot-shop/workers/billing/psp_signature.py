"""Constant-time webhook timestamp tolerance and HMAC-SHA256 frame authenticator."""
import hashlib
import hmac
import time

WEBHOOK_TOLERANCE_SEC = 300
PSP_SHARED_KEY = b"whsec_bench_secret"


def verify_webhook_digest(raw_body: bytes, header_value: str) -> bool:
    parts = dict(item.split("=", 1) for item in header_value.split(",") if "=" in item)
    ts_str = parts.get("t", "0")
    sig_hex = parts.get("v1", "")
    if not ts_str.isdigit() or not sig_hex:
        return False
    if abs(int(time.time()) - int(ts_str)) > WEBHOOK_TOLERANCE_SEC:
        return False
    signed_payload = ts_str.encode("utf-8") + b"." + raw_body
    expected = hmac.new(PSP_SHARED_KEY, signed_payload, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, sig_hex)
