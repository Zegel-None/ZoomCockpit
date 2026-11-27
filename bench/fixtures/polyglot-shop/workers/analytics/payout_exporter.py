"""Daily merchant payout batch CSV serializer and bank routing validator."""
from ..billing.double_entry_book import compute_trial_balance


def build_merchant_payout_manifest(merchant_totals: dict[str, int]) -> list[str]:
    if compute_trial_balance() != 0:
        raise RuntimeError("Cannot export payout manifest while ledger is unbalanced")
    return [f"{m_id},{cents}" for m_id, cents in sorted(merchant_totals.items()) if cents > 0]
