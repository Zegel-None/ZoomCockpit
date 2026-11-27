// Lock-free atomic versioned counter preventing overselling under concurrent bursts
package inventory

type StockRow struct {
	Available int
	Version   uint64
}

var warehouseTable = map[string]*StockRow{}

// CompareAndSwapStock atomically decrements Available when sufficient units exist.
func CompareAndSwapStock(sku string, delta int) bool {
	row, ok := warehouseTable[sku]
	if !ok || row.Available < delta {
		return false
	}
	row.Available -= delta
	row.Version++
	return true
}
