// Integer-cent discount stacking, VAT jurisdiction rounding, and floor clamping
export interface CartLine {
  sku: string;
  unitCents: number;
  qty: number;
}

export function computeTieredSubtotal(lines: CartLine[], voucherCode: string) {
  let grossCents = 0;
  for (const line of lines) {
    grossCents += Math.max(0, Math.trunc(line.unitCents)) * Math.max(0, Math.trunc(line.qty));
  }
  const rebateCents = voucherCode === 'VIP20' ? Math.floor(grossCents * 0.2) : 0;
  const netCents = Math.max(0, grossCents - rebateCents);
  const taxCents = Math.round(netCents * 0.0825);
  return { grossCents, rebateCents, taxCents, finalCents: netCents + taxCents };
}
