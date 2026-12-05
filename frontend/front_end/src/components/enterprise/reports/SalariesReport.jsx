import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import instance from "../../../api/axiosInstance";
import { useCalendar } from "../../../hooks/useCalendar";
import usePermissions from "../../../hooks/usePermissions";
import { formatApiError } from "../../../utils/apiErrors";
import { ENGLISH_SHAMSI_MONTHS } from "../../../utils/calendar";
import PageHeader from "../../shared/PageHeader";
import PayrollReports from "../../payroll/PayrollReports";
import { Button } from "../../payroll/PayrollUI";
import { cleanPayload, currentPeriod } from "../../payroll/payrollUtils";

const controlClass = "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-cyan-600 focus:ring-2 focus:ring-cyan-100";

export default function SalariesReport() {
  const calendar = useCalendar("payroll");
  const { hasPermission: can } = usePermissions();
  const [filters, setFilters] = useState(() => ({ ...currentPeriod(calendar.calendar), category: "", currency: "" }));
  const [applied, setApplied] = useState(filters);
  const [revision, setRevision] = useState(0);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const paramsKey = JSON.stringify(cleanPayload(applied));

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    instance.get("/v1/payroll-reports/", { params: JSON.parse(paramsKey), signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setReport(data); })
      .catch((failure) => { if (!controller.signal.aborted) setError(formatApiError(failure)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [paramsKey, revision]);

  const update = (key, value) => setFilters((previous) => ({ ...previous, [key]: value }));
  const refresh = () => setRevision((value) => value + 1);
  function reset() {
    const next = { ...currentPeriod(calendar.calendar), category: "", currency: "" };
    setFilters(next);
    setApplied(next);
  }

  return <div className="space-y-6">
    <PageHeader title="Salaries Report" description="Review fixed salaries, teacher percentage earnings, payments, and outstanding balances."
      actions={<Button onClick={refresh} disabled={loading}><RefreshCw size={15}/>Refresh</Button>}/>
    <form onSubmit={(event) => { event.preventDefault(); setApplied({ ...filters }); }} className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="text-sm font-semibold text-slate-900">Report filters</h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <label className="space-y-1 text-sm"><span className="font-medium text-slate-700">Payroll calendar</span><select aria-label="Report calendar" className={controlClass} value={filters.period_calendar} onChange={(event) => setFilters((previous) => ({ ...previous, ...currentPeriod(event.target.value) }))}><option value="shamsi">Shamsi</option><option value="gregorian">Gregorian</option></select></label>
        <label className="space-y-1 text-sm"><span className="font-medium text-slate-700">Month</span><select aria-label="Report month" className={controlClass} value={filters.month} onChange={(event) => update("month", Number(event.target.value))}>{Array.from({ length: 12 }, (_, index) => <option key={index} value={index + 1}>{filters.period_calendar === "shamsi" ? ENGLISH_SHAMSI_MONTHS[index] : new Intl.DateTimeFormat("en", { month: "long" }).format(new Date(2026, index, 1))}</option>)}</select></label>
        <label className="space-y-1 text-sm"><span className="font-medium text-slate-700">Year</span><input aria-label="Report year" className={controlClass} type="number" required min={filters.period_calendar === "shamsi" ? 1200 : 2000} max={filters.period_calendar === "shamsi" ? 1700 : 9998} value={filters.year} onChange={(event) => update("year", event.target.value)}/></label>
        <label className="space-y-1 text-sm"><span className="font-medium text-slate-700">Employee category</span><select aria-label="Report employee category" className={controlClass} value={filters.category} onChange={(event) => update("category", event.target.value)}><option value="">All employees</option><option value="teacher">Teachers</option><option value="staff">Other staff</option></select></label>
        <label className="space-y-1 text-sm"><span className="font-medium text-slate-700">Currency</span><input aria-label="Report currency" className={controlClass} value={filters.currency} maxLength={3} pattern="[A-Z]{3}" placeholder="All currencies" title="Enter a three-letter currency code, such as AFN or USD, or leave blank for all." onChange={(event) => update("currency", event.target.value.toUpperCase())}/></label>
      </div>
      <div className="flex flex-wrap gap-2"><Button primary type="submit" disabled={loading}>Apply filters</Button><Button onClick={reset} disabled={loading}>Reset</Button></div>
    </form>
    {loading && <div role="status" className="space-y-3 rounded-xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">Loading salary report…</p>{[0, 1, 2].map((value) => <div key={value} className="h-10 animate-pulse rounded-lg bg-slate-100"/>)}</div>}
    {error && <div role="alert" className="space-y-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"><p>{error}</p><Button onClick={refresh}>Try again</Button></div>}
    {!loading && !error && report && <PayrollReports report={report} filters={JSON.parse(paramsKey)} can={can}/>}
  </div>;
}
