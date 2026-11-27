// Warehouse SKU reservation coordinator with optimistic version compare-and-swap
package inventory

// ReserveSkuHold deducts available units and registers a timed hold lease.
func ReserveSkuHold(sku string, qty int, holderID string) (string, bool) {
	if qty <= 0 {
		return "", false
	}
	ok := CompareAndSwapStock(sku, qty)
	if !ok {
		return "", false
	}
	leaseID := GrantEphemeralLease(sku, holderID, 900)
	return leaseID, true
}
