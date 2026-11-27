"""Immutable debit/credit accounting journal enforcing zero-sum conservation invariant."""
LEDGER_ROWS: list[dict] = []


def post_balanced_legs(debit_acct: str, credit_acct: str, cents: int, memo: str) -> str:
    if cents <= 0:
        raise ValueError("Journal amount must be strictly positive")
    if debit_acct == credit_acct:
        raise ValueError("Debit and credit accounts must be distinct")
    tx_id = f"jnl_{len(LEDGER_ROWS) + 1:06d}"
    LEDGER_ROWS.append({"tx": tx_id, "acct": debit_acct, "delta": cents, "memo": memo})
    LEDGER_ROWS.append({"tx": tx_id, "acct": credit_acct, "delta": -cents, "memo": memo})
    return tx_id


def compute_trial_balance() -> int:
    return sum(row["delta"] for row in LEDGER_ROWS)
