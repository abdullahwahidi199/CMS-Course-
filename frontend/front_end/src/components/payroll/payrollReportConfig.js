import { money } from "./payrollUtils.js";

export const datasetLabels = { payroll: "Monthly payroll", class_earnings: "Teacher class earnings", fixed_salaries: "Fixed salary expenses",
  percentage_salaries: "Percentage salary expenses", outstanding: "Outstanding salaries", payments: "Payment history",
  advances: "Current advance balances", adjustments: "Bonuses, deductions & corrections", categories: "Employee category totals" };

export function reportColumns(dataset) {
  const currencyColumn = { key: "currency", label: "Currency" };
  const cashColumn = (key, label) => ({ key, label, render: (row) => money(row[key], row.currency) });
  if (dataset === "class_earnings") return [
    { key: "employee", label: "Teacher" }, { key: "class_name", label: "Class" }, { key: "period_start", label: "Payroll period" },
    { key: "contributing_students", label: "Students" }, cashColumn("collected_tuition", "Collected tuition"), cashColumn("refunded_tuition", "Refunds"),
    cashColumn("eligible_revenue", "Eligible revenue"), { key: "percentage", label: "Share (%)" }, cashColumn("earnings", "Earnings"),
  ];
  if (dataset === "payments") return [
    { key: "employee", label: "Employee" }, { key: "payment_date", label: "Paid on" }, { key: "method", label: "Method" },
    { key: "reference", label: "Reference" }, cashColumn("amount", "Paid"), { key: "payroll_id", label: "Payroll" },
  ];
  if (dataset === "advances") return [
    { key: "employee", label: "Employee" }, { key: "advance_date", label: "Advance date" }, cashColumn("amount", "Issued"),
    cashColumn("recovered", "Recovered"), cashColumn("outstanding", "Outstanding"), cashColumn("reserved", "Scheduled recovery"),
  ];
  if (dataset === "adjustments") return [
    { key: "employee", label: "Employee" }, { key: "kind", label: "Type" }, { key: "date", label: "Payroll date" },
    cashColumn("amount", "Amount"), { key: "status", label: "Status" }, { key: "reason", label: "Reason" },
  ];
  if (dataset === "categories") return [{ key: "category", label: "Employee category" }, currencyColumn, cashColumn("gross", "Gross earnings")];
  return [
    { key: "employee", label: "Employee" }, { key: "category", label: "Category" }, { key: "period_start", label: "Period start" },
    { key: "status", label: "Status" }, cashColumn("base", "Fixed"), cashColumn("percentage", "Percentage"), cashColumn("gross", "Gross"),
    cashColumn("bonuses", "Bonuses"), cashColumn("deductions", "Deductions"), cashColumn("advance_recovery", "Advance recovered"),
    cashColumn("corrections", "Corrections"), cashColumn("net", "Net"), cashColumn("paid", "Paid"), cashColumn("outstanding", "Outstanding"),
  ];
}

