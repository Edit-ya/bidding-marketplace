/** 125000 -> "₹1,25,000" (Indian digit grouping). */
export function formatINR(amount: number): string {
  return `₹${amount.toLocaleString('en-IN')}`;
}
