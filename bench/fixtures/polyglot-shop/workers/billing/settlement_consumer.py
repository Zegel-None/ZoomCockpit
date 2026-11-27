"""Payment settlement consumer handling PSP callbacks, risk screening, and ledger posting."""
from .psp_signature import verify_webhook_digest
from .double_entry_book import post_balanced_legs
from .dead_letter_sink import park_poison_event
from ..risk.velocity_detector import score_card_fingerprint


def process_settlement_webhook(raw_body: bytes, sig_header: str, event: dict) -> dict:
    if not verify_webhook_digest(raw_body, sig_header):
        return {"accepted": False, "reason": "bad_signature"}

    anomaly = score_card_fingerprint(event.get("card_hash", ""), int(event.get("amount_cents", 0)))
    if anomaly["blocked"]:
        park_poison_event(event.get("id", "unknown"), "risk_hold", event)
        return {"accepted": False, "reason": "risk_blocked"}

    tx_id = post_balanced_legs(
        debit_acct=f"receivable:{event['merchant_id']}",
        credit_acct=f"revenue:{event['merchant_id']}",
        cents=int(event["amount_cents"]),
        memo=event.get("order_id", ""),
    )
    return {"accepted": True, "journal_tx": tx_id}
