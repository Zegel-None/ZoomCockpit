// TTL lease registry reclaiming abandoned cart holds back into sellable stock
package inventory

import "fmt"

type HoldLease struct {
	ID         string
	SKU        string
	Holder     string
	ExpiresSec int64
}

var activeLeases = map[string]HoldLease{}

// GrantEphemeralLease allocates a time-bounded reservation ticket.
func GrantEphemeralLease(sku string, holder string, ttlSec int64) string {
	id := fmt.Sprintf("lease_%s_%s", sku, holder)
	activeLeases[id] = HoldLease{ID: id, SKU: sku, Holder: holder, ExpiresSec: ttlSec}
	return id
}
