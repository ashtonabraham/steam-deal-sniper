/**
 * Formats an amount given in the currency's minor unit, as ITAD's amountInt:
 * cents for USD, whole yen for JPY (which has no minor unit).
 */
export function formatMoney(minor: number | null, currency: string | null): string {
  if (minor === null || currency === null) return "—";
  if (minor === 0) return "Free";
  const fmt = new Intl.NumberFormat("en", { style: "currency", currency });
  return fmt.format(minor / 10 ** (fmt.resolvedOptions().maximumFractionDigits ?? 2));
}
