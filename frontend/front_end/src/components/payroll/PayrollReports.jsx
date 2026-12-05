import { useState } from "react";
import { Download } from "lucide-react";
import { useToast } from "../../hooks/useToast";
import { formatApiError } from "../../utils/apiErrors";
import { downloadReport } from "./payrollApi";
import { datasetLabels, reportColumns } from "./payrollReportConfig";
import { money } from "./payrollUtils";
import { Button, Panel, Table } from "./PayrollUI";

export default function PayrollReports({ report = {}, filters, can }) {
  const [dataset, setDataset] = useState("payroll");
  const [exporting, setExporting] = useState(false);
  const { notify } = useToast();
  const rows = (report[dataset] || []).map((row, index) => ({ ...row, id: row.id || index + 1 }));
  const columns = reportColumns(dataset);
  const currencyColumns = columns.some((column) => column.key === "currency")
    ? columns : [columns[0], { key: "currency", label: "Currency" }, ...columns.slice(1)];

  async function exportCsv() {
    setExporting(true);
    try { await downloadReport(filters, dataset); }
    catch (failure) { notify(formatApiError(failure), "error"); }
    finally { setExporting(false); }
  }

  return <div className="space-y-5">
    {(report.summary || []).map((summary) => <section key={summary.currency} aria-label={summary.currency + " salary totals"} className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm"><h2 className="font-semibold text-slate-900">{summary.currency} salary totals</h2><span className="text-slate-500">{summary.employees} employees · {summary.pending} draft or pending payrolls</span></div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[
        ["Net payroll", summary.net, "Gross " + money(summary.gross, summary.currency)],
        ["Already paid", summary.paid, "Payments against these payroll records"],
        ["Outstanding", summary.outstanding, "Remaining salary balance"],
        ["Percentage earnings", summary.percentage, "Fixed salaries " + money(summary.fixed, summary.currency)],
      ].map(([label, value, hint]) => <article key={label} className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-medium text-slate-500">{label}</p><p className="mt-2 break-words text-xl font-semibold text-slate-900">{money(value, summary.currency)}</p><p className="mt-2 text-xs leading-5 text-slate-500">{hint}</p></article>)}</div>
    </section>)}
    <Panel title="Salary reports" description="Totals use saved payroll, including drafts and pending review. Payment history follows disbursement dates. Currencies are shown separately."
      actions={<div className="flex flex-wrap items-center gap-2"><select aria-label="Salary report type" className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700" value={dataset} onChange={(event) => setDataset(event.target.value)}>{Object.entries(datasetLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
        {can("payroll.export") && <Button onClick={exportCsv} disabled={exporting || !rows.length}><Download size={15}/>{exporting ? "Exporting…" : "Export CSV"}</Button>}</div>}/>
    {dataset === "advances" && <p className="text-sm text-slate-500">Advance balances show current outstanding and scheduled recovery amounts.</p>}
    <Table key={dataset} can={can} title={datasetLabels[dataset]} rows={rows} columns={currencyColumns} empty="No salary records match these filters."/>
  </div>;
}
