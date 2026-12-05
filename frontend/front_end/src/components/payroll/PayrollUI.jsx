import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import DataTable from "../shared/DataTable";
import { money } from "./payrollUtils";

export function Button({ children, primary = false, danger = false, className = "", ...props }) {
  return <button type="button" {...props} className={"inline-flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition disabled:cursor-wait disabled:opacity-50 " + (primary ? "border-cyan-700 bg-cyan-700 text-white hover:bg-cyan-800 " : danger ? "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 " : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 ") + className}>{children}</button>;
}

export function Panel({ title, description, children, actions }) {
  return <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
    {(title || actions) && <div className="mb-4 flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-sm font-semibold text-slate-900">{title}</h2>{description && <p className="mt-1 max-w-3xl text-xs leading-5 text-slate-500">{description}</p>}</div>{actions}</div>}{children}
  </section>;
}

export function Badge({ value }) {
  const colors = {
    draft: "bg-slate-100 text-slate-600", pending: "bg-amber-50 text-amber-800",
    pending_review: "bg-amber-50 text-amber-800", approved: "bg-cyan-50 text-cyan-800",
    partially_paid: "bg-blue-50 text-blue-800", paid: "bg-emerald-50 text-emerald-800",
    cancelled: "bg-rose-50 text-rose-700",
  };
  return <span className={"inline-flex rounded-full px-2.5 py-1 text-xs font-medium " + (colors[value] || colors.draft)}>{String(value || "draft").replaceAll("_", " ")}</span>;
}

export function Modal({ title, children, onClose, wide = false, maxWidth = "max-w-2xl", busy = false, side = false, inactive = false }) {
  const container = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement;
    container.current?.focus();
    return () => previous?.focus?.();
  }, []);
  function onKeyDown(event) {
    if (inactive) return;
    if (event.key === "Escape") {
      event.stopPropagation();
      if (!busy) { event.preventDefault(); closeRef.current(); }
    }
    if (event.key === "Tab") {
      const items = [...container.current.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]')]
        .filter((element) => element.tabIndex >= 0 && element.getClientRects().length);
      if (!items.length) { event.preventDefault(); return; }
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === container.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  }
  return <div inert={inactive} aria-hidden={inactive || undefined} onPointerDown={(event) => {
    if (side && !busy && !inactive && event.target === event.currentTarget) closeRef.current();
  }} className={"fixed inset-0 z-[80] flex bg-slate-950/45 backdrop-blur-sm " + (side ? "justify-end" : "items-start justify-center overflow-y-auto p-3 sm:p-8")}>
    <section ref={container} role="dialog" aria-modal={!inactive} aria-label={title} tabIndex={-1} onKeyDown={onKeyDown} className={"w-full bg-slate-50 shadow-2xl outline-none " + (side ? "flex h-full min-w-0 max-w-5xl flex-col sm:w-[94vw]" : "my-auto rounded-2xl " + (wide ? "max-w-6xl" : maxWidth))}>
      <div className={"sticky top-0 z-10 flex shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white px-5 py-4 " + (side ? "" : "rounded-t-2xl")}><h2 className="font-semibold text-slate-900">{title}</h2><button type="button" onClick={onClose} disabled={busy} aria-label="Close dialog" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X size={18}/></button></div>
      <div className={"space-y-5 p-4 sm:p-6 " + (side ? "min-h-0 flex-1 overflow-y-auto" : "")}>{children}</div>
    </section>
  </div>;
}

export function Table({ can, ...props }) {
  return <DataTable {...props} calendarModule="payroll" allowExport={can?.("payroll.export") || false} />;
}

export function Totals({ record }) {
  const rows = [
    ["Fixed salary", record.base_amount], ["Percentage earnings", record.percentage_amount],
    ["Bonuses", record.bonus_amount], ["Deductions", record.deduction_amount],
    ["Advance recovery", record.recovery_amount], ["Historical corrections", record.correction_amount],
  ];
  return <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">{rows.map(([label, value]) => <div key={label}><dt className="text-xs text-slate-500">{label}</dt><dd className="mt-1 text-sm font-semibold text-slate-900">{money(value, record.currency)}</dd></div>)}</dl>;
}

export function Breakdown({ snapshot, can }) {
  const classes = snapshot?.class_breakdown || [];
  const segments = snapshot?.fixed_segments || [];
  return <div className="space-y-4">
    {segments.length > 0 && <Table can={can} title="Fixed salary agreements" rows={segments.map((row) => ({ ...row, key: row.id }))} columns={[
      { key: "from", label: "From" }, { key: "to", label: "To" }, { key: "fixed_amount", label: "Monthly agreement" },
      { key: "days", label: "Days in period" }, { key: "earnings", label: "Earnings", render: (row) => money(row.earnings, snapshot.currency) },
    ]} />}
    <Table can={can} title="Class earnings" empty="No percentage-based collections in this period." rows={classes.map((row) => ({ ...row, id: row.class_agreement_id }))} columns={[
      { key: "class_name", label: "Class" }, { key: "contributing_students", label: "Students" },
      { key: "collected_tuition", label: "Tuition collected", render: (row) => money(row.collected_tuition, snapshot.currency) },
      { key: "refunded_tuition", label: "Refunds", render: (row) => money(row.refunded_tuition, snapshot.currency) },
      { key: "eligible_revenue", label: "Net eligible", render: (row) => money(row.eligible_revenue, snapshot.currency) },
      { key: "percentage", label: "Share", render: (row) => row.percentage + "%" },
      { key: "earnings", label: "Earnings", render: (row) => money(row.earnings, snapshot.currency) },
    ]} />
    <p className="text-xs leading-5 text-slate-500">Earnings use actual tuition collected during the payroll dates. Receipts already reflect discounts. Refunds use the original collection’s share. Fixed salaries use calendar-day proration when an agreement covers part of a month.</p>
  </div>;
}
