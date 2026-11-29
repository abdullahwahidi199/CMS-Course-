export function formatBillingPeriod(invoice) {
  if (invoice.period_label) return invoice.period_label;
  const month = invoice.billing_month ?? invoice.month;
  const year = invoice.billing_year ?? invoice.year;
  if (!month || !year) return "-";
  const calendar = invoice.period_calendar || (Number(year) <= 1700 ? "shamsi" : "gregorian");
  return `${month}/${year} (${calendar === "shamsi" ? "Shamsi" : "Gregorian"})`;
}
