"""Exponential backoff quarantine store for unprocessable payment notifications."""
QUARANTINE_BIN: list[dict] = []


def park_poison_event(event_id: str, reason_code: str, raw_doc: dict, attempt: int = 1) -> dict:
    delay_sec = min(3600, (2 ** attempt) * 15)
    ticket = {
        "event_id": event_id,
        "reason": reason_code,
        "next_retry_sec": delay_sec,
        "snapshot": raw_doc,
    }
    QUARANTINE_BIN.append(ticket)
    return ticket
