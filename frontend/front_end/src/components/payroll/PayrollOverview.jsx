import { Chart as ChartJS, CategoryScale, LinearScale, BarElement, ArcElement, Tooltip, Legend } from "chart.js";
import { Bar, Doughnut } from "react-chartjs-2";
import { Panel } from "./PayrollUI";
import { money } from "./payrollUtils";
import { createAnalyticsChartOptions } from "../shared/chartOptions";

ChartJS.register(CategoryScale, LinearScale, BarElement, ArcElement, Tooltip, Legend);
const salaryBarOptions = createAnalyticsChartOptions();
salaryBarOptions.plugins.legend.display = false;

export default function PayrollOverview({ report }) {
  const groups = report?.summary || [];
  if (!groups.length) return <Panel title="No payroll generated for this period" description="Configure salary profiles, review tuition allocations, then generate monthly payroll."><p className="text-sm text-slate-500">The overview will show actual payroll records as they are generated.</p></Panel>;
  return <div className="space-y-5">{groups.map((summary) => {
    const trend = (report.trend || []).filter((row) => row.currency === summary.currency);
    const categories = (report.categories || []).filter((row) => row.currency === summary.currency);
    return <div key={summary.currency} className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[["Net payroll", money(summary.net, summary.currency), summary.employees + " employees"],
          ["Total paid", money(summary.paid, summary.currency), "Salary payments against this payroll"],
          ["Outstanding", money(summary.outstanding, summary.currency), summary.pending + " pending payrolls"],
          ["Gross earnings", money(summary.gross, summary.currency), "Fixed " + money(summary.fixed, summary.currency) + " · Shares " + money(summary.percentage, summary.currency)],
        ].map(([label, value, detail]) => <article key={label} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"><p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p><p className="mt-2 text-2xl font-semibold tracking-tight text-slate-900">{value}</p><p className="mt-2 text-xs leading-5 text-slate-500">{detail}</p></article>)}
      </div>
      <div className="grid gap-5 lg:grid-cols-3">
        <Panel title={"Monthly payroll · " + summary.currency} description="Stored gross earnings, including Draft and Pending Review payroll.">
          <div className="h-64"><Bar data={{ labels: trend.map((row) => row.month + "/" + row.year), datasets: [{ label: "Gross salary", data: trend.map((row) => Number(row.gross)), backgroundColor: "#0e7490", borderRadius: 4, maxBarThickness: 16, barPercentage: 0.55, categoryPercentage: 0.65 }] }} options={salaryBarOptions}/></div>
        </Panel>
        <Panel title="Earnings by employee category" description={summary.currency + " · Selected payroll period"}>
          {categories.every((row) => Number(row.gross) >= 0) && categories.some((row) => Number(row.gross) > 0) ? <div className="mx-auto h-64 max-w-xs"><Doughnut data={{ labels: categories.map((row) => row.category === "teacher" ? "Teachers" : "Other staff"), datasets: [{ data: categories.map((row) => Number(row.gross)), backgroundColor: ["#0e7490", "#94a3b8"], borderWidth: 0 }] }} options={{ maintainAspectRatio: false, cutout: "80%", plugins: { legend: { position: "bottom" } } }}/></div> : <dl className="space-y-4 py-4">{categories.map((row) => <div key={row.category} className="flex justify-between gap-3 text-sm"><dt>{row.category === "teacher" ? "Teachers" : "Other staff"}</dt><dd className="font-semibold">{money(row.gross, row.currency)}</dd></div>)}</dl>}
        </Panel>
        <Panel title="Collection-based accounting" description="Teacher shares follow the date money is received.">
          <ol className="space-y-4 text-sm leading-6 text-slate-600"><li><strong className="text-slate-900">1. Configure agreements.</strong> Set a fixed salary or an independent share for each class.</li><li><strong className="text-slate-900">2. Review collections.</strong> Confirm any mixed-fee or legacy receipt allocations.</li><li><strong className="text-slate-900">3. Review and approve.</strong> Generate a Draft, inspect its receipts, then record salary payments.</li></ol>
        </Panel>
      </div>
    </div>;
  })}</div>;
}
