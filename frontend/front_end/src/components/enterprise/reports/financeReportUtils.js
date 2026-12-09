export const FINANCE_PERMISSIONS = ["reports.view", "fees.view", "expenses.view", "stationery.view"];

export function financeChange(current, previous, lowerIsBetter = false) {
  if (previous === null || previous === undefined) return null;
  const difference = Number(current) - Number(previous);
  return {
    amount: Math.abs(difference),
    direction: difference > 0 ? "higher" : difference < 0 ? "lower" : "unchanged",
    positive: lowerIsBetter ? difference < 0 : difference > 0,
  };
}

export function financeChartData(rows, colors = {}) {
  return {
    labels: rows.map((row) => row.label),
    datasets: [
      { type: "bar", label: "Income", data: rows.map((row) => Number(row.income)), backgroundColor: colors.income || "#0d9488", order: 2 },
      { type: "bar", label: "Spending", data: rows.map((row) => Number(row.spending)), backgroundColor: colors.spending || "#f4a261", order: 2 },
      { type: "line", label: "Net remaining", data: rows.map((row) => Number(row.net)), borderColor: colors.net || "#475569", backgroundColor: colors.net || "#475569", borderDash: [4, 4], order: 1 },
    ],
  };
}
