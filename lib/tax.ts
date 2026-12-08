// Step 10: VAT on receipts. Fares include VAT when "VAT included" is on (the default): a receipt then shows
// "of which VAT". When it is off, the firm adds VAT itself on its EBM receipt and Flyt shows no VAT line.

/** The VAT inside an amount that already includes it, to the nearest Rwf (halves up). */
export function vatOf(amount: number, ratePercent: number) {
  if (amount <= 0 || ratePercent <= 0) return 0
  return Math.floor((amount * ratePercent + (100 + ratePercent) / 2) / (100 + ratePercent))
}

/** The VAT line for a receipt, or nothing when the firm is not VAT registered or fares do not include VAT. */
export function receiptVat(amount: number, settings: { vatRate: number; vatIncluded: boolean }, vatRegistered: boolean | undefined) {
  if (!vatRegistered || !settings.vatIncluded) return undefined
  return { rate: settings.vatRate, amount: vatOf(amount, settings.vatRate) }
}
