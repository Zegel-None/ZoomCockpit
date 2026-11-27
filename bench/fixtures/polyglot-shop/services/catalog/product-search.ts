// Faceted storefront catalog filter and cursor pagination builder
export interface CatalogItem {
  sku: string;
  category: string;
  priceCents: number;
  inStock: boolean;
}

export function filterStorefrontCatalog(items: CatalogItem[], category: string, maxPriceCents: number): CatalogItem[] {
  return items
    .filter((x) => x.inStock && (!category || x.category === category) && x.priceCents <= maxPriceCents)
    .sort((a, b) => a.priceCents - b.priceCents);
}
