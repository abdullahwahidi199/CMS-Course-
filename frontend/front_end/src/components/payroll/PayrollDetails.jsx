import { useEffect, useId, useRef, useState } from "react";
import { PencilLine } from "lucide-react";
import { formatApiError } from "../../utils/apiErrors";
import { Badge, Breakdown, Button, Modal, Panel, Table, Totals } from "./PayrollUI";
import { additionalPaymentAction, money, payrollActions, positive } from "./payrollUtils";
import PayrollForm from "./PayrollForm";

const actionLabels = { recalculate: "Recalculate Draft", submit: "Submit for review", "return-to-draft": "Return to Draft", approve: "Approve payroll", pay: "Record payment", reconcile: "Check source changes", cancel: "Cancel payroll", receipt: "Print / Save PDF" };

export default function PayrollDetails({ record, can, onAction, onClose, busy, form, onCloseForm, onFormBusy }) {
  const snapshot = record.calculation_snapshot || {};
  const collections = (snapshot.contributions || []).map((item, index) => ({ ...item.snapshot, id: index + 1 }));
  const additional = record.additional_earnings || {};
  const additionalAction = additionalPaymentAction(record, can);
  const paymentForm = useRef(null);
  useEffect(() => { if (form) paymentForm.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }, [form]);
  return <Modal title={"Payroll · " + record.employee_snapshot.name} onClose={onClose} side busy={busy}>
    <Panel title={record.employee_snapshot.name} description={record.employee_snapshot.position + " · " + record.month + "/" + record.year + " (" + record.period_calendar + ") · " + record.period_start + " to " + record.period_end} actions={<Badge value={record.status}/>}>
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        {[["Net payable", record.net_payable], ["Total paid", record.paid_amount], ["Outstanding", record.outstanding_amount]].map(([label, value]) =>
          <div key={label} className="rounded-lg bg-slate-50 p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-xl font-semibold text-slate-900">{money(value, record.currency)}</p></div>)}
      </div>
      {positive(record.employee_debit) && <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Employee debit: {money(record.employee_debit, record.currency)}. Record a separately approved deduction in a future payroll to recover this amount.</p>}
      <Totals record={record}/>
      <div className="mt-5 flex flex-wrap gap-2 border-t border-slate-100 pt-4"><Button disabled={busy} onClick={() => onAction("refresh", record)}>Refresh earnings</Button>{payrollActions(record, can).map((action) =>
        <Button key={action} disabled={busy} primary={action === "approve" || action === "pay"} danger={action === "cancel"} onClick={() => onAction(action, record)}>{actionLabels[action]}</Button>)}</div>
    </Panel>
    {additional.error && <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900"><p className="font-semibold">Collection changes need review</p><p>{formatApiError({ response: { data: additional.error } })}</p></div>}
    {positive(additional.amount) && <section className="space-y-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-4"><div><h2 className="font-semibold text-emerald-950">New earnings available</h2><p className="mt-1 text-sm leading-6 text-emerald-800">{additional.receipt_count} new tuition {additional.receipt_count === 1 ? "receipt" : "receipts"} in this payroll period. Previous salary payments are already deducted.</p></div><p className="text-xl font-semibold text-emerald-950">+{money(additional.amount, record.currency)}</p></div>
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-emerald-900">Amount due after approval: <strong>{money(additional.payable_amount, record.currency)}</strong></p>
        {!form && (additionalAction ? <Button primary disabled={busy} onClick={() => onAction(additionalAction, record)}>{additionalAction === "pay-new" ? "Record additional payment" : "Approve new earnings"}</Button> : <p className="text-sm text-emerald-800">The new earnings need approval before payment.</p>)}</div>
      <details className="rounded-lg border border-emerald-200 bg-white p-3"><summary className="cursor-pointer text-sm font-medium text-emerald-900">View new collections and teacher shares</summary><div className="mt-3 overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b border-slate-200 text-xs text-slate-500"><th className="p-2">Receipt / student</th><th className="p-2">Class</th><th className="p-2">Eligible tuition</th><th className="p-2">Share</th><th className="p-2 text-right">Earnings</th></tr></thead><tbody>{(additional.rows || []).map((row, index) => <tr key={index} className="border-b border-slate-100 last:border-0"><td className="p-2"><p>{row.receipt_number}</p><p className="text-xs text-slate-500">{row.student_name} · {row.transaction_date}{row.kind !== "collection" ? " · " + row.kind : ""}</p></td><td className="p-2">{row.batch_name}</td><td className="whitespace-nowrap p-2">{money(row.eligible_amount, record.currency)}</td><td className="p-2">{row.percentage}%</td><td className="whitespace-nowrap p-2 text-right font-medium">{money(row.earnings, record.currency)}</td></tr>)}</tbody></table></div></details>
    </section>}
    {form && <div ref={paymentForm}><PayrollForm key={form.title + form.endpoint} definition={form} onClose={onCloseForm} onBusyChange={onFormBusy} onRefresh={() => onAction("refresh", record)}/></div>}
    <Breakdown snapshot={snapshot} can={can}/>
    <Table can={can} title="Contributing receipts and refund adjustments" rows={collections} empty="No percentage-based collection transactions." columns={[
      { key: "student_name", label: "Student" }, { key: "batch_name", label: "Class" }, { key: "receipt_number", label: "Original receipt" },
      { key: "collection_date", label: "Collected on" }, { key: "transaction_date", label: "Payroll attribution date" },
      { key: "academic_period", label: "Academic fee period", accessor: (row) => row.academic_month + "/" + row.academic_year },
      { key: "kind", label: "Type" }, { key: "invoice_discount", label: "Invoice discount (reference)", render: (row) => money(row.invoice_discount, record.currency) },
      { key: "eligible_amount", label: "Eligible cash", render: (row) => money(row.eligible_amount, record.currency) },
      { key: "percentage", label: "Original share", render: (row) => row.percentage + "%" },
      { key: "earnings", label: "Earnings", render: (row) => money(row.earnings, record.currency) },
    ]}/>
    <Table can={can} title="Approved bonuses, deductions and recoveries" rows={snapshot.adjustments || []} columns={[
      { key: "kind", label: "Type" }, { key: "reason", label: "Reason" }, { key: "amount", label: "Amount", render: (row) => money(row.amount, record.currency) },
      { key: "advance_id", label: "Advance" }, { key: "source_payroll_id", label: "Corrected payroll" },
    ]}/>
    <Table can={can} title="Salary payment history" rows={record.payments || []} columns={[
      { key: "payment_date", label: "Date" }, { key: "payment_method", label: "Method" }, { key: "reference_number", label: "Reference" },
      { key: "amount", label: "Paid", render: (row) => money(row.amount, record.currency) }, { key: "recorded_by", label: "Recorded by" },
    ]}/>
    <Table can={can} title="Approval and audit history" rows={record.audit_events || []} columns={[
      { key: "created_at", label: "Recorded on" }, { key: "action", label: "Action" }, { key: "actor", label: "User" }, { key: "reason", label: "Reason" },
    ]}/>
    <p className="text-xs text-slate-500">Revision {record.revision} · Calculation policy {snapshot.policy} · Earlier revisions and payments remain in the audit history. New collections are added after approval. Invoice discounts are not deducted from cash again.</p>
  </Modal>;
}

export function ProfileDetails({ profile, history = [], can, onForm, onPreview, onOpenPayroll, onClose, busy = false, inactive = false, initialTab = "details" }) {
  const [activeTab, setActiveTab] = useState(initialTab);
  const [preview, setPreview] = useState({ loading: true, calculation: null, error: "" });
  const [previewRevision, setPreviewRevision] = useState(0);
  const tabRefs = useRef({});
  const id = useId();
  const tabs = [["details", "Agreements & history"], ["preview", "Preview selected period"]];

  useEffect(() => {
    if (activeTab !== "preview") return;
    const controller = new AbortController();
    setPreview({ loading: true, calculation: null, error: "" });
    onPreview(profile, controller.signal).then((calculation) => {
      if (!controller.signal.aborted) setPreview({ loading: false, calculation, error: "" });
    }).catch((failure) => {
      if (!controller.signal.aborted) setPreview({ loading: false, calculation: null, error: formatApiError(failure) });
    });
    return () => controller.abort();
  }, [activeTab, onPreview, profile, previewRevision]);

  function navigateTabs(event, index) {
    let next;
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    else return;
    event.preventDefault();
    const tab = tabs[next][0];
    setActiveTab(tab);
    tabRefs.current[tab]?.focus();
  }

  return <Modal title={"Salary profile · " + profile.employee_name} onClose={onClose} side inactive={inactive}>
    <Panel title={profile.employee_name} description={profile.position + (profile.department ? " · " + profile.department : "")}>
      <p className="mb-4 text-sm text-slate-500">{profile.category} · {profile.is_active ? "Active" : "Inactive"}</p>
      <div className="flex flex-wrap gap-2">
        {(can("payroll.create_agreements") || can("payroll.update_agreements")) && <Button aria-haspopup="dialog" onClick={() => onForm("primary", { profile })} className="shadow-sm hover:shadow-md active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-600"><PencilLine size={16} aria-hidden="true"/>Configure salary</Button>}
        {profile.category === "teacher" && (can("payroll.create_agreements") || can("payroll.update_agreements")) && <Button onClick={() => onForm("classShare", { profile })}>Configure class percentage</Button>}
        {can("payroll.update_agreements") && <Button onClick={() => onForm("status", { profile })}>{profile.is_active ? "Deactivate" : "Activate"}</Button>}
      </div>
    </Panel>
    <div role="tablist" aria-label="Salary profile sections" className="flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1.5">
      {tabs.map(([tab, label], index) => <button key={tab} type="button" role="tab"
        id={id + "-tab-" + tab} aria-selected={activeTab === tab} aria-controls={id + "-panel-" + tab}
        tabIndex={activeTab === tab ? 0 : -1} ref={(element) => { tabRefs.current[tab] = element; }}
        onClick={() => setActiveTab(tab)} onKeyDown={(event) => navigateTabs(event, index)}
        className={"whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium " + (activeTab === tab ? "bg-cyan-700 text-white" : "text-slate-600 hover:bg-slate-50")}>{label}</button>)}
    </div>
    <section role="tabpanel" id={id + "-panel-details"} aria-labelledby={id + "-tab-details"} hidden={activeTab !== "details"} tabIndex={0} className="space-y-5">
    <Table can={can} title="Salary agreement history" rows={profile.agreements || []} empty="No salary agreement configured." columns={[
      { key: "salary_type", label: "Salary type" }, { key: "fixed_amount", label: "Monthly amount", render: (row) => row.salary_type === "fixed" ? money(row.fixed_amount, row.currency) : "Class-specific shares" },
      { key: "effective_from", label: "Effective from" }, { key: "effective_to", label: "Effective to", render: (row) => row.effective_to || "Open" },
      { key: "reason", label: "Reason" },
    ]} actions={(row) => can("payroll.update_agreements") ? [{ label: "End agreement", onClick: () => onForm("closePrimary", { row, profile }) }] : []}/>
    {profile.category === "teacher" && <>
      <Panel title="Existing class assignments"><div className="flex flex-wrap gap-2">{profile.assigned_classes?.length ? profile.assigned_classes.map((item) => <span key={item.id} className="rounded-lg bg-cyan-50 px-3 py-2 text-sm text-cyan-900">{item.name}</span>) : <p className="text-sm text-slate-500">No current class assignments. Assign this teacher to an active batch in Batch Management first.</p>}</div></Panel>
      <Table can={can} title="Class percentage history" rows={profile.class_agreements || []} empty="Apply the same percentage to all assigned classes, or configure each class individually." columns={[
        { key: "batch_name", label: "Class" }, { key: "percentage", label: "Teacher share", render: (row) => row.percentage + "%" },
        { key: "effective_from", label: "Effective from" }, { key: "effective_to", label: "Effective to", render: (row) => row.effective_to || "Open" },
        { key: "reason", label: "Agreement" },
      ]} actions={(row) => can("payroll.update_agreements") ? [{ label: "End agreement", onClick: () => onForm("closeShare", { row, profile }) }] : []}/>
    </>}
    <Table can={can} title="Profile audit history" rows={history} columns={[
      { key: "created_at", label: "Recorded on" }, { key: "action", label: "Action" }, { key: "actor", label: "User" }, { key: "reason", label: "Reason" },
    ]}/>
    </section>
    <section role="tabpanel" id={id + "-panel-preview"} aria-labelledby={id + "-tab-preview"} hidden={activeTab !== "preview"} aria-busy={preview.loading} tabIndex={0} className="space-y-5">
      {preview.loading && <div role="status" className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-500">Calculating salary for the selected period…</div>}
      {preview.error && <div role="alert" className="space-y-3 rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800"><p>{preview.error}</p><Button onClick={() => setPreviewRevision((value) => value + 1)}>Try again</Button></div>}
      {preview.calculation && <>
        <Panel title="Calculated salary preview" description="This is a live preview. Generate payroll to store and review an auditable snapshot.">
          <p className="mb-4 text-xl font-semibold">{money(preview.calculation.totals.net_payable, preview.calculation.currency)}</p>
          <Totals record={{ ...preview.calculation.totals, currency: preview.calculation.currency }}/>
        </Panel>
        {preview.calculation.payroll && <Panel title="Payments for this period" description="Review the balance after earlier payments before recording another payment.">
          <dl className="mb-4 grid gap-3 sm:grid-cols-3">{[
            ["Already paid", preview.calculation.payroll.paid_amount],
            ["New earnings", preview.calculation.payroll.additional_earnings.amount],
            ["Amount due after approval", preview.calculation.payroll.additional_earnings.payable_amount],
          ].map(([label, value]) => <div key={label}><dt className="text-xs text-slate-500">{label}</dt><dd className="mt-1 text-lg font-semibold">{money(value, preview.calculation.currency)}</dd></div>)}</dl>
          <Button primary disabled={busy} onClick={() => onOpenPayroll(preview.calculation.payroll.id)}>Review payroll & payments</Button>
        </Panel>}
        <Breakdown snapshot={preview.calculation.snapshot} can={can}/>
      </>}
    </section>
  </Modal>;
}
