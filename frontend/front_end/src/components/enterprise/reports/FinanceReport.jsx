import { BarElement, CategoryScale, Chart as ChartJS, Legend, LinearScale, LineElement, PointElement, Tooltip } from "chart.js";
import { ArrowDownLeft, ArrowRight, ArrowUpRight, CalendarDays, ChartNoAxesCombined, Check, Download, Info, RefreshCw, Wallet } from "lucide-react";
import { useEffect, useState } from "react";
import { Bar } from "react-chartjs-2";
import { useSearchParams } from "react-router-dom";
import instance from "../../../api/axiosInstance";
import { useCalendar } from "../../../hooks/useCalendar";
import usePermissions from "../../../hooks/usePermissions";
import { formatApiError } from "../../../utils/apiErrors";
import { CalendarDateRangePicker } from "../../shared/CalendarDatePicker";
import { createAnalyticsChartOptions } from "../../shared/chartOptions";
import { FINANCE_PERMISSIONS, financeChange, financeChartData } from "./financeReportUtils";
import "./financeReport.css";

ChartJS.register(CategoryScale, LinearScale, BarElement, PointElement, LineElement, Tooltip, Legend);
const ENDPOINT = "/v1/finance-report/";
const PRESETS = [["today", "Today"], ["this_month", "This month"], ["last_month", "Last month"], ["this_year", "This year"], ["all_time", "All time"], ["custom", "Custom dates"]];
const money = (value) => Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function Change({ current, previous, currency, lowerIsBetter }) {
  const change = financeChange(current, previous, lowerIsBetter);
  if (!change) return <span className="finance-comparison">Across all recorded activity</span>;
  if (change.direction === "unchanged") return <span className="finance-comparison">Unchanged from previous period</span>;
  return <span className={`finance-comparison ${change.positive ? "is-positive" : "is-negative"}`}>
    {change.direction === "higher" ? <ArrowUpRight size={14} /> : <ArrowDownLeft size={14} />}
    {currency} {money(change.amount)} {change.direction}<span className="finance-comparison-context"> vs previous period</span>
  </span>;
}

function FinanceSummary({ data }) {
  const { summary, previous, currency } = data;
  const negative = Number(summary.net) < 0;
  return <div className="finance-summary">
    <section className={`finance-net-card ${negative ? "is-deficit" : ""}`} aria-label="Net remaining">
      <div className="finance-net-top"><span className="finance-eyebrow">THE BIG PICTURE</span><Wallet size={21} aria-hidden="true" /></div>
      <div className="finance-net-label">{negative ? "Net shortfall" : "Net remaining"}</div>
      <div className="finance-net-amount"><span>{currency}</span> {money(summary.net)}</div>
      <p>{negative ? "Spending exceeded income in this period." : "Your income after recorded spending in this period."}</p>
      <div className="finance-net-footer"><Change current={summary.net} previous={previous?.net} currency={currency} /></div>
    </section>
    <section className="finance-metric">
      <div className="finance-metric-top"><span>Total income</span><span className="finance-icon income"><ArrowDownLeft size={19} aria-hidden="true" /></span></div>
      <div className="finance-metric-amount"><span>{currency}</span> {money(summary.income)}</div>
      <p>Collected payments, less refunds</p>
      <Change current={summary.income} previous={previous?.income} currency={currency} />
    </section>
    <section className="finance-metric">
      <div className="finance-metric-top"><span>Total spending</span><span className="finance-icon spending"><ArrowUpRight size={19} aria-hidden="true" /></span></div>
      <div className="finance-metric-amount"><span>{currency}</span> {money(summary.spending)}</div>
      <p>Expenses, salaries, and advances</p>
      <Change current={summary.spending} previous={previous?.spending} currency={currency} lowerIsBetter />
    </section>
  </div>;
}

// Scriptable colors are re-resolved by the shared chart theme refresh on every
// theme switch, system preference change, and print event.
const chartColor = (variable, fallback) => ({ chart }) =>
  getComputedStyle(chart.canvas).getPropertyValue(variable).trim() || fallback;
const FINANCE_CHART_COLORS = {
  income: chartColor("--fin-chart-income", "#0d9488"),
  spending: chartColor("--fin-chart-spending", "#f4a261"),
  net: chartColor("--fin-chart-net", "#475569"),
};

function FinanceTrend({ data }) {
  const [view, setView] = useState("chart");
  const options = createAnalyticsChartOptions();
  options.plugins.legend.display = false;
  options.plugins.tooltip.callbacks = { label: (context) => `${context.dataset.label}: ${data.currency} ${money(context.parsed.y)}` };
  return <section className="finance-panel">
    <div className="finance-panel-heading">
      <div><h2>Income & spending over time</h2><p>{data.granularity === "daily" ? "Daily" : "Monthly"} movement · {data.currency}</p></div>
      <div className="finance-view-switch" role="group" aria-label="Trend view">{["chart", "table"].map((type) => <button type="button" key={type} aria-pressed={view === type} onClick={() => setView(type)}>{type === "chart" ? "Chart" : "Table"}</button>)}</div>
    </div>
    <div className="finance-legend" aria-label="Chart legend"><span><i className="income" />Income</span><span><i className="spending" />Spending</span><span><i className="net" />Net remaining</span></div>
    {view === "chart" ? <div className="finance-chart"><Bar data={financeChartData(data.trend, FINANCE_CHART_COLORS)} options={options} role="img" aria-label="Income, spending and net remaining by period. Switch to Table for exact values." /></div> : <div className="finance-table-scroll"><table className="finance-table"><caption className="sr-only">Income and spending by period in {data.currency}</caption><thead><tr><th scope="col">Period</th><th scope="col">Income</th><th scope="col">Spending</th><th scope="col">Net remaining</th></tr></thead><tbody>{data.trend.map((row) => <tr key={row.date}><th scope="row">{row.label}</th><td>{money(row.income)}</td><td>{money(row.spending)}</td><td className={Number(row.net) < 0 ? "finance-negative" : "finance-positive"}>{money(row.net)}</td></tr>)}</tbody></table></div>}
  </section>;
}

function FinanceBreakdown({ data }) {
  const { summary, currency } = data;
  const categories = data.expense_categories;
  const largest = Math.max(...categories.map((row) => Number(row.amount)), 1);
  return <div className="finance-breakdowns">
    <section className="finance-panel"><div className="finance-panel-heading"><div><h2>Where income comes from</h2><p>Every collection accounted for</p></div><span className="finance-icon income"><ArrowDownLeft size={19} aria-hidden="true" /></span></div>
      <div className="finance-income-row"><div><span className="finance-source-dot income" /><span>Student fee collections</span></div><strong>{money(summary.fee_collections)}</strong></div>
      <div className="finance-income-row"><div><span className="finance-source-dot sales" /><span>Paid stationery sales</span></div><strong>{money(summary.stationery_collections)}</strong></div>
      <div className="finance-income-row finance-muted"><div><span className="finance-source-dot refunds" /><span>Refunds & reversals</span></div><strong>−{money(summary.refunds)}</strong></div>
      <div className="finance-income-total"><span>Total income <small>{currency}</small></span><strong>{money(summary.income)}</strong></div>
      <div className="finance-equation"><span>{money(summary.income)}<small>income</small></span><b>−</b><span>{money(summary.spending)}<small>spending</small></span><b>=</b><span className={Number(summary.net) < 0 ? "finance-negative" : "finance-positive"}>{money(summary.net)}<small>net remaining</small></span></div>
    </section>
    <section className="finance-panel"><div className="finance-panel-heading"><div><h2>Where the money goes</h2><p>Spending by category · {currency}</p></div><span className="finance-icon spending"><ArrowUpRight size={19} aria-hidden="true" /></span></div>
      {categories.length ? <div className="finance-categories">{categories.map((row, index) => <div key={row.name} className="finance-category"><div className="finance-category-heading"><span>{row.name}</span><strong>{money(row.amount)} <small>{Number(summary.spending) > 0 ? `${(Number(row.amount) / Number(summary.spending) * 100).toFixed(1)}%` : ""}</small></strong></div><div className="finance-category-track"><div style={{ width: `${Math.max(0, Number(row.amount) / largest * 100)}%`, opacity: Math.max(.45, 1 - index * .08) }} /></div></div>)}</div> : <div className="finance-category-empty"><Check size={24} aria-hidden="true" /><p>No spending recorded for this period.</p></div>}
    </section>
  </div>;
}

export default function FinanceReport() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { hasAllPermissions, hasPermission: can } = usePermissions();
  const calendar = useCalendar("reports");
  const [draft, setDraft] = useState(() => ({ start_date: searchParams.get("start_date") || "", end_date: searchParams.get("end_date") || "" }));
  const [customOpen, setCustomOpen] = useState(searchParams.get("period") === "custom");
  const [validation, setValidation] = useState("");
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  const [failure, setFailure] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const period = searchParams.get("period") || "this_month";
  const currencyParam = searchParams.get("currency");
  const requestParams = { period };
  if (currencyParam) requestParams.currency = currencyParam;
  if (period === "custom") {
    requestParams.start_date = searchParams.get("start_date") || "";
    requestParams.end_date = searchParams.get("end_date") || "";
  }
  const queryKey = new URLSearchParams(requestParams).toString();
  const requestKey = `${queryKey}|${revision}`;
  const allowed = hasAllPermissions(FINANCE_PERMISSIONS);
  const data = result?.key === requestKey ? result.data : null;
  const error = failure?.key === requestKey ? failure.message : "";
  const loading = allowed && !data && !error;

  useEffect(() => {
    if (!allowed) return;
    const controller = new AbortController();
    instance.get(`${ENDPOINT}?${queryKey}`, { signal: controller.signal }).then((response) => {
      if (!controller.signal.aborted) setResult({ key: requestKey, data: response.data });
    }).catch((err) => {
      if (!controller.signal.aborted) setFailure({ key: requestKey, message: formatApiError(err) });
    });
    return () => controller.abort();
  }, [queryKey, requestKey, allowed]);

  const choosePeriod = (next) => {
    setExportError("");
    if (next === "custom") { setCustomOpen(true); return; }
    setCustomOpen(false);
    setValidation("");
    setSearchParams({ period: next, ...(currencyParam ? { currency: currencyParam } : {}) });
  };
  const applyDates = (event) => {
    event.preventDefault();
    if (!draft.start_date || !draft.end_date) { setValidation("Choose both a start date and an end date."); return; }
    if (draft.start_date > draft.end_date) { setValidation("Start date must be on or before end date."); return; }
    setValidation("");
    setSearchParams({ period: "custom", ...draft, ...(currencyParam ? { currency: currencyParam } : {}) });
  };
  const download = async () => {
    setExporting(true);
    setExportError("");
    try {
      const response = await instance.get(`${ENDPOINT}?${queryKey}&export=csv`, { responseType: "blob" });
      const url = URL.createObjectURL(response.data);
      const link = document.createElement("a");
      link.href = url;
      link.download = `finance-report-${data.currency}-${data.period.end_date}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setExportError("The report could not be exported. Please try again."); }
    finally { setExporting(false); }
  };

  if (!allowed) return <div className="finance-report"><div className="finance-notice" role="alert"><Info size={20} /><p>Finance Report requires access to reports, fees, expenses, and stationery. Ask an administrator to update your role.</p></div></div>;

  return <div className="finance-report">
    <header className="finance-header"><div><div className="finance-kicker"><ChartNoAxesCombined size={16} aria-hidden="true" /> FINANCIAL OVERVIEW</div><h1>Finance Report</h1><p>Your income, your spending, and what is left. All in one place.</p></div><div className="finance-header-actions"><button type="button" className="finance-button" disabled={loading} onClick={() => setRevision((value) => value + 1)}><RefreshCw size={16} className={loading ? "finance-spin" : ""} />Refresh</button>{can("reports.export") && <button type="button" className="finance-button primary" onClick={download} disabled={!data || exporting}><Download size={16} />{exporting ? "Exporting..." : "Export CSV"}</button>}</div></header>
    <section className="finance-filter-bar" aria-label="Finance report filters"><div className="finance-periods" role="group" aria-label="Reporting period">{PRESETS.map(([value, label]) => <button type="button" key={value} aria-pressed={customOpen ? value === "custom" : period === value} onClick={() => choosePeriod(value)}>{label}</button>)}</div><label className="finance-currency"><span>Currency</span><select aria-label="Report currency" value={data?.currency || currencyParam || ""} disabled={loading || !data} onChange={(event) => { setExportError(""); setSearchParams({ ...requestParams, currency: event.target.value }); }}>{!data && <option value={currencyParam || ""}>{currencyParam || "Loading..."}</option>}{data?.currencies.map((code) => <option key={code} value={code}>{code}</option>)}</select></label></section>
    {customOpen && <form className="finance-custom-dates" onSubmit={applyDates}><div><CalendarDateRangePicker module="reports" locale="en" startValue={draft.start_date} endValue={draft.end_date} onStartChange={(value) => setDraft((current) => ({ ...current, start_date: value }))} onEndChange={(value) => setDraft((current) => ({ ...current, end_date: value }))} /></div><button type="submit" className="finance-button primary">Apply dates<ArrowRight size={15} /></button>{validation && <p className="finance-validation" role="alert">{validation}</p>}</form>}
    {exportError && <p className="finance-validation" role="alert">{exportError}</p>}
    {loading && <div className="finance-loading" role="status" aria-label="Loading finance report"><div className="finance-skeleton-cards">{[1, 2, 3].map((key) => <div key={key} />)}</div><div className="finance-skeleton-chart" /><span className="sr-only">Calculating your finance report...</span></div>}
    {error && <div className="finance-error" role="alert"><Info size={24} /><h2>We could not load your finance report</h2><p>{error}</p><button type="button" className="finance-button primary" onClick={() => setRevision((value) => value + 1)}>Try again</button></div>}
    {data && <>
      <div className="finance-period-caption"><span><CalendarDays size={15} aria-hidden="true" />{data.period.start_date ? `${calendar.formatDate(data.period.start_date, { locale: "en" })} – ${calendar.formatDate(data.period.end_date, { locale: "en" })}` : `All activity through ${calendar.formatDate(data.period.end_date, { locale: "en" })}`}</span><span>{data.summary.transaction_count} recorded transactions · {data.currency} only</span></div>
      {(data.coverage.unassigned_transactions > 0 || data.coverage.partial_sales > 0) && <div className="finance-notice" role="status"><Info size={19} aria-hidden="true" /><div><strong>Some records need more detail</strong><p>{data.coverage.unassigned_transactions > 0 && `${data.coverage.unassigned_transactions} transactions with no recorded currency are excluded. Older stationery sales may have no currency record. `}{data.coverage.partial_sales > 0 && `${data.coverage.partial_sales} partial stationery sales are excluded because the collected amount is not recorded. `}Totals below include amounts that can be verified in {data.currency}.</p></div></div>}
      <FinanceSummary data={data} />
      {!data.summary.transaction_count && <div className="finance-empty"><span className="finance-icon income"><Wallet size={24} /></span><div><h2>No activity in this period</h2><p>Try a different date range or currency. Your totals will appear as payments and expenses are recorded.</p></div></div>}
      <FinanceTrend data={data} />
      <FinanceBreakdown data={data} />
      <footer className="finance-footnote"><Info size={17} aria-hidden="true" /><div><p>How your totals work</p><span>Income includes collected fees after refunds. Spending includes recorded expenses, including archived entries, salary payments, and advances counted once. Expense payment dates are used when available; otherwise, the expense date is used. Currencies are kept separate. Net remaining is the result for this period, before any opening balance.</span>{data.comparison_period && <span className="finance-comparison-dates">Compared with {calendar.formatDate(data.comparison_period.start_date, { locale: "en" })} – {calendar.formatDate(data.comparison_period.end_date, { locale: "en" })} (the preceding period of equal length).</span>}</div></footer>
    </>}
  </div>;
}
