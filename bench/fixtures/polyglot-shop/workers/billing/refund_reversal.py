"""Refund workflow reversing settled charges and restoring merchant contra-accounts."""
from .double_entry_book import post_balanced_legs


def execute_partial_refund(merchant_id: str, order_id: str, refund_cents: int) -> str:
    return post_balanced_legs(
        debit_acct=f"contra_refund:{merchant_id}",
        credit_acct=f"receivable:{merchant_id}",
        cents=refund_cents,
        memo=f"refund:{order_id}",
    )
