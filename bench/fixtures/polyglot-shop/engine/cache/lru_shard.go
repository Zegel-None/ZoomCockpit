// Sharded FNV-1a read-through cache ring for hot product metadata
package cache

type CacheEntry struct {
	Key   string
	Value []byte
}

var ringShards [16]map[string]CacheEntry

// LookupShardSlot hashes a cache key onto one of 16 fixed shards.
func LookupShardSlot(key string) int {
	var h uint32 = 2166136261
	for i := 0; i < len(key); i++ {
		h ^= uint32(key[i])
		h *= 16777619
	}
	return int(h % 16)
}
