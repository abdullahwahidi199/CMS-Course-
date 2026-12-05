import { useCallback, useEffect, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { Banknote, Plus, RefreshCw } from "lucide-react";
import instance from "../../api/axiosInstance";
import { useCalendar } from "../../hooks/useCalendar";
import usePermissions from "../../hooks/usePermissions";
import { useToast } from "../../hooks/useToast";
import { formatApiError } from "../../utils/apiErrors";
import { ENGLISH_SHAMSI_MONTHS } from "../../utils/calendar";
import PageHeader from "../shared/PageHeader";
import PayrollForm from "./PayrollForm";
import PayrollDetails, { ProfileDetails } from "./PayrollDetails";
import PayrollOverview from "./PayrollOverview";
import PayrollReports from "./PayrollReports";
import { Badge, Button, Modal, Panel, Table } from "./PayrollUI";
import { buildForm } from "./payrollForms";
import { allRows, loadWorkspace, printSalary } from "./payrollApi";
import { applicableAgreement, cleanPayload, currentPeriod, money, positive } from "./payrollUtils";

const base = "/admin/dashboard/payroll";
const sections = [["overview", "Overview"], ["profiles", "Salary Profiles"], ["monthly", "Monthly Payroll"],
  ["payments", "Salary Payments"], ["advances", "Advances"], ["adjustments", "Bonuses & Deductions"],
  ["collections", "Tuition Allocations"], ["reports", "Payroll Reports"]];
const selectClass = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 outline-none focus:border-cyan-600";
export default function PayrollPage() {
  const location = useLocation();
  const calendar = useCalendar("payroll");
  const { hasPermission: can } = usePermissions();
  const { notify } = useToast();
  const rawSection = location.pathname.slice(base.length).split("/").filter(Boolean)[0] || "overview";
  const section = sections.some(([key]) => key === rawSection) ? rawSection : "overview";
  const [period, setPeriod] = useState(() => currentPeriod(calendar.calendar));
  const [profileFilter, setProfileFilter] = useState("");
  const [category, setCategory] = useState("");
  const [currency, setCurrency] = useState("");
  const [status, setStatus] = useState("");
  const [unallocated, setUnallocated] = useState(false);
  const [revision, setRevision] = useState(0);
  const [workspace, setWorkspace] = useState({ profiles: [], options: {} });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(null);
  const [detail, setDetail] = useState(null);
  const [profileDetail, setProfileDetail] = useState(null);
  const [extra, setExtra] = useState(null);
  const filters = cleanPayload({ ...period, profile: profileFilter, category, currency,
    ...(section === "monthly" ? { status } : {}), ...(section === "collections" && unallocated ? { unallocated: "true" } : {}) });
  const filterKey = JSON.stringify(filters);
  const reload = useCallback(() => setRevision((value) => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    if (section === "reports" && !can("payroll.reports")) {
      setError("You do not have permission to view payroll reports.");
      setLoading(false);
      return () => controller.abort();
    }
    loadWorkspace(section, JSON.parse(filterKey), controller.signal).then((next) => {
      if (!controller.signal.aborted) setWorkspace(next);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(formatApiError(failure));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [section, filterKey, revision, can]);

  const profiles = workspace.profiles || [];
  const options = workspace.options || {};
  const visibleProfiles = profiles.filter((row) => (!category || row.category === category) && (!profileFilter || String(row.id) === profileFilter));
  const currencies = [...new Set(["AFN", ...profiles.flatMap((row) => row.agreements.map((agreement) => agreement.currency))])];

  async function showPayroll(id, closeProfile = false) {
    try { setBusy(true); setDetail((await instance.get("/v1/payroll/" + id + "/")).data); if (closeProfile) setProfileDetail(null); }
    catch (failure) { notify(formatApiError(failure), "error"); }
    finally { setBusy(false); }
  }

  async function refreshProfile(profile) {
    const [current, history] = await Promise.all([
      instance.get("/v1/salary-profiles/" + profile.id + "/"),
      instance.get("/v1/salary-profiles/" + profile.id + "/history/"),
    ]);
    setProfileDetail((previous) => previous?.profile.id === profile.id
      ? { ...previous, profile: current.data, history: history.data } : previous);
  }

  async function showProfile(profile, initialTab = "details") {
    setProfileDetail({ profile, history: [], initialTab });
    try { await refreshProfile(profile); }
    catch (failure) { notify(formatApiError(failure), "error"); }
  }

  async function perform(endpoint, payload, method = "post") {
    const { data } = await instance.request({ method, url: endpoint, data: payload });
    if (profileDetail) {
      try { await refreshProfile(profileDetail.profile); }
      catch (failure) { notify("Saved, but the profile could not be refreshed. " + formatApiError(failure), "error"); }
    }
    setForm(null);
    setExtra(null);
    if (detail) await showPayroll(detail.id);
    reload();
    notify(endpoint.endsWith("/pay/") ? "Salary payment recorded."
      : endpoint === "/v1/teacher-class-salaries/bulk/" ? "Percentage applied to " + data.count + (data.count === 1 ? " class." : " classes.")
        : "Payroll record saved.", "success");
    return data;
  }

  async function openForm(kind, context = {}) {
    let advances = workspace.advances || [];
    if (kind === "adjustment") {
      try { advances = await allRows("/v1/salary-advances/"); }
      catch (failure) { notify(formatApiError(failure), "error"); return; }
    }
    setForm(buildForm(kind, { options, profiles, advances, can, perform, ...context }));
  }

  const preview = useCallback(async (profile, signal) => {
    const { data } = await instance.post("/v1/payroll/preview/", { ...period, profile: profile.id }, { signal });
    return data;
  }, [period]);

  async function payrollAction(action, record) {
    if (action === "refresh") { setForm(null); await showPayroll(record.id); return; }
    if (["recalculate", "return-to-draft", "cancel", "pay", "pay-new"].includes(action)) { openForm(action, { row: record }); return; }
    try {
      setBusy(true);
      if (action === "receipt") { await printSalary(record); return; }
      if (action === "reconcile") {
        const { data } = await instance.get("/v1/payroll/" + record.id + "/reconcile/");
        setExtra({ kind: "reconcile", title: "Source changes · " + record.employee_snapshot.name, record, result: data });
        return;
      }
      await instance.post("/v1/payroll/" + record.id + "/" + action + "/", action === "include-collections" ? { expected_fingerprint: record.additional_earnings.fingerprint } : {});
      await showPayroll(record.id);
      reload();
      notify("Payroll status updated.", "success");
    } catch (failure) { notify(formatApiError(failure), "error"); }
    finally { setBusy(false); }
  }

  async function generate() {
    try {
      setBusy(true);
      const { data } = await instance.post("/v1/payroll/generate/", cleanPayload({
        ...period, category, currency, ...(profileFilter ? { profile_ids: [Number(profileFilter)] } : {}),
      }));
      notify(data.created.length + " payroll records created; " + data.existing.length + " existing records retained.", "success");
      reload();
    } catch (failure) { notify(formatApiError(failure), "error"); }
    finally { setBusy(false); }
  }

  async function approveAdjustment(row) {
    try { setBusy(true); await instance.post("/v1/payroll-adjustments/" + row.id + "/approve/", {}); reload(); notify("Adjustment approved. Recalculate any existing Draft payroll to include it.", "success"); }
    catch (failure) { notify(formatApiError(failure), "error"); }
    finally { setBusy(false); }
  }

  const monthlyColumns = [
    { key: "employee", label: "Employee", accessor: (row) => row.employee_snapshot.name },
    { key: "status", label: "Status", render: (row) => <Badge value={row.status}/> },
    { key: "additional_earnings", label: "New earnings", render: (row) => positive(row.additional_earnings?.amount)
      ? <div className="whitespace-nowrap"><span className="font-semibold text-emerald-700">+{money(row.additional_earnings.amount, row.currency)}</span><p className="mt-1 text-xs text-slate-500">{row.additional_earnings.receipt_count} new receipts</p></div>
      : row.additional_earnings?.error ? <span className="text-xs font-medium text-amber-700">Needs review</span> : "—" },
    ...[["gross_amount", "Gross"], ["bonus_amount", "Bonuses"], ["deduction_amount", "Deductions"], ["recovery_amount", "Advance recovery"], ["net_payable", "Net payable"], ["paid_amount", "Paid"], ["outstanding_amount", "Outstanding"]].map(([key, label]) => ({ key, label, render: (row) => money(row[key], row.currency) })),
  ];

  return <div className="space-y-5">
    <PageHeader title="Salary & Payroll" description="Salary agreements, tuition collection shares, approvals and payments." actions={<Button onClick={reload} disabled={loading || busy}><RefreshCw size={15}/>Refresh</Button>}/>
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div><h1 className="text-xl font-semibold tracking-tight text-slate-900">Salary & Payroll</h1><p className="mt-1 text-sm text-slate-500">Accurate earnings. Clear payment history.</p></div>
      {section === "profiles" && can("payroll.create_agreements") && <Button primary onClick={() => openForm("profile")} disabled={loading}><Plus size={16}/>Add salary profile</Button>}
      {section === "monthly" && can("payroll.generate") && <Button primary onClick={generate} disabled={loading || busy}><Banknote size={16}/>{busy ? "Generating…" : "Generate payroll"}</Button>}
      {section === "advances" && can("payroll.manage_advances") && <Button primary onClick={() => openForm("advance")} disabled={loading}><Plus size={16}/>Issue advance</Button>}
      {section === "adjustments" && can("payroll.manage_adjustments") && <Button primary onClick={() => openForm("adjustment")} disabled={loading}><Plus size={16}/>Add adjustment</Button>}
    </div>
    <nav aria-label="Payroll sections" className="flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1.5">{sections.filter(([key]) => key !== "reports" || can("payroll.reports")).map(([key, label]) =>
      <NavLink key={key} to={base + "/" + key} className={"whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium " + (section === key ? "bg-cyan-700 text-white" : "text-slate-600 hover:bg-slate-50")}>{label}</NavLink>)}</nav>
    <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4">
      <label className="space-y-1 text-xs font-medium text-slate-500"><span className="block">Payroll calendar</span><select aria-label="Payroll calendar" className={selectClass} value={period.period_calendar} onChange={(event) => setPeriod(currentPeriod(event.target.value))}><option value="shamsi">Shamsi</option><option value="gregorian">Gregorian</option></select></label>
      <label className="space-y-1 text-xs font-medium text-slate-500"><span className="block">Month</span><select aria-label="Payroll month" className={selectClass} value={period.month} onChange={(event) => setPeriod({ ...period, month: Number(event.target.value) })}>{Array.from({ length: 12 }, (_, index) => <option key={index} value={index + 1}>{period.period_calendar === "shamsi" ? ENGLISH_SHAMSI_MONTHS[index] : new Intl.DateTimeFormat("en", { month: "long" }).format(new Date(2026, index, 1))}</option>)}</select></label>
      <label className="space-y-1 text-xs font-medium text-slate-500"><span className="block">Year</span><input aria-label="Payroll year" className={selectClass + " w-24"} type="number" min={period.period_calendar === "shamsi" ? 1200 : 2000} max={period.period_calendar === "shamsi" ? 1700 : 9998} value={period.year} onChange={(event) => setPeriod({ ...period, year: event.target.value })}/></label>
      <label className="space-y-1 text-xs font-medium text-slate-500"><span className="block">Category</span><select aria-label="Employee category" className={selectClass} value={category} onChange={(event) => { setCategory(event.target.value); setProfileFilter(""); }}><option value="">All employees</option><option value="teacher">Teachers</option><option value="staff">Other staff</option></select></label>
      <label className="min-w-44 flex-1 space-y-1 text-xs font-medium text-slate-500"><span className="block">Employee</span><select aria-label="Employee" className={selectClass + " w-full"} value={profileFilter} onChange={(event) => setProfileFilter(event.target.value)}><option value="">All employees</option>{profiles.filter((row) => !category || row.category === category).map((row) => <option key={row.id} value={row.id}>{row.employee_name}</option>)}</select></label>
      <label className="space-y-1 text-xs font-medium text-slate-500"><span className="block">Currency</span><select aria-label="Payroll currency" className={selectClass} value={currency} onChange={(event) => setCurrency(event.target.value)}><option value="">All currencies</option>{currencies.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
      {section === "monthly" && <label className="space-y-1 text-xs font-medium text-slate-500"><span className="block">Status</span><select aria-label="Payroll status" className={selectClass} value={status} onChange={(event) => setStatus(event.target.value)}><option value="">All statuses</option>{["draft", "pending_review", "approved", "partially_paid", "paid", "cancelled"].map((value) => <option key={value} value={value}>{value.replaceAll("_", " ")}</option>)}</select></label>}
    </div>
    <div className="rounded-lg border border-cyan-100 bg-cyan-50 px-4 py-3 text-xs leading-5 text-cyan-900">Teacher shares follow actual tuition collection dates. New collections can be approved and paid after an earlier salary payment. Unpaid fees earn no salary.</div>
    {error && <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">{error}<Button className="ml-3" onClick={reload}>Retry</Button></div>}
    {loading && <div role="status" className="space-y-3 rounded-xl border border-slate-200 bg-white p-6">{[0, 1, 2].map((value) => <div key={value} className="h-12 animate-pulse rounded-lg bg-slate-100"/>)}<span className="sr-only">Loading payroll records…</span></div>}
    {!loading && !error && <>
      {section === "overview" && <PayrollOverview report={workspace.report}/>}
      {section === "profiles" && <Table can={can} title="Salary profiles" rows={visibleProfiles} empty="Add an existing teacher or staff member to configure their salary." columns={[
        { key: "employee_name", label: "Employee" }, { key: "position", label: "Position" }, { key: "category", label: "Category" },
        { key: "salary_type", label: "Current salary type", accessor: (row) => applicableAgreement(row)?.salary_type || "Not configured" },
        { key: "agreed_salary", label: "Current agreement", accessor: (row) => { const agreement = applicableAgreement(row); return agreement?.salary_type === "fixed" ? money(agreement.fixed_amount, agreement.currency) : agreement ? "Individual class shares" : "Configure salary"; } },
        { key: "is_active", label: "Status", render: (row) => row.is_active ? "Active" : "Inactive" },
      ]} actions={(row) => [{ label: "View & configure", onClick: () => showProfile(row) }, { label: "Preview", onClick: () => showProfile(row, "preview") }]}/>}
      {section === "monthly" && <Table can={can} title="Monthly payroll" rows={workspace.records || []} columns={monthlyColumns} empty="No payroll records for this period. Generate payroll after configuring salary agreements." actions={(row) => [{ label: positive(row.additional_earnings?.amount) ? "Review new earnings" : "Review details", onClick: () => showPayroll(row.id) }]}/>}
      {section === "payments" && <Table can={can} title="Salary payment history" rows={workspace.payments || []} columns={[
        { key: "employee_name", label: "Employee" }, { key: "payment_date", label: "Payment date" }, { key: "amount", label: "Paid", render: (row) => money(row.amount, row.currency) },
        { key: "payment_method", label: "Method" }, { key: "reference_number", label: "Reference" }, { key: "recorded_by", label: "Recorded by" },
      ]} actions={(row) => [{ label: "View payroll", onClick: () => showPayroll(row.payroll) }]}/>}
      {section === "advances" && <Table can={can} title="Salary advances" rows={workspace.advances || []} columns={[
        { key: "employee_name", label: "Employee" }, { key: "status", label: "Status", accessor: (row) => row.balances.status, render: (row) => <Badge value={row.balances.status}/> }, { key: "advance_date", label: "Issued on" }, { key: "amount", label: "Advance", render: (row) => money(row.amount, row.currency) },
        { key: "recovered", label: "Recovered", accessor: (row) => row.balances.recovered, render: (row) => money(row.balances.recovered, row.currency) },
        { key: "outstanding", label: "Outstanding", accessor: (row) => row.balances.outstanding, render: (row) => money(row.balances.outstanding, row.currency) },
        { key: "reserved", label: "Scheduled", accessor: (row) => row.balances.reserved, render: (row) => money(row.balances.reserved, row.currency) },
        { key: "reason", label: "Reason" },
      ]} actions={(row) => [{ label: "History", onClick: () => setExtra({ kind: "advance", title: "Advance history · " + row.employee_name, row }) },
        ...(can("payroll.manage_advances") && positive(row.balances.available_to_schedule) ? [{ label: "Schedule recovery", onClick: () => openForm("recovery", { row }) }] : [])]}/>}
      {section === "adjustments" && <Table can={can} title="Bonuses, deductions and corrections" rows={workspace.adjustments || []} columns={[
        { key: "employee_name", label: "Employee" }, { key: "kind", label: "Type" }, { key: "adjustment_date", label: "Payroll date" },
        { key: "amount", label: "Amount", render: (row) => money(row.amount, row.currency) }, { key: "status", label: "Status", render: (row) => <Badge value={row.status}/> },
        { key: "reason", label: "Reason" }, { key: "payroll", label: "Payroll" }, { key: "source_payroll", label: "Corrected payroll" },
      ]} actions={(row) => [
        ...(row.status === "pending" && can("payroll.approve") ? [{ label: "Approve", onClick: () => approveAdjustment(row) }] : []),
        ...(row.status !== "cancelled" && (row.kind === "correction" ? can("payroll.correct") : row.kind === "recovery" ? can("payroll.manage_advances") : can("payroll.manage_adjustments")) ? [{ label: "Cancel", onClick: () => openForm("cancel-adjustment", { row }) }] : []),
        ...(row.payroll ? [{ label: "View payroll", onClick: () => showPayroll(row.payroll) }] : []),
      ]}/>}
      {section === "collections" && <div className="space-y-4">
        <Panel title="Tuition collection allocations" description="Review mixed-fee and legacy receipts before generating percentage payroll. Collection dates and original receipts remain permanent."><label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={unallocated} onChange={(event) => setUnallocated(event.target.checked)}/>Show receipts requiring allocation only</label></Panel>
        <Table can={can} title="Student collections" rows={workspace.collections || []} columns={[
          { key: "receipt_number", label: "Receipt" }, { key: "student_name", label: "Student" }, { key: "batch_name", label: "Class" },
          { key: "payment_date", label: "Collected on" }, { key: "academic_period", label: "Academic fee period", accessor: (row) => row.academic_month + "/" + row.academic_year },
          { key: "amount_paid", label: "Actual payment", render: (row) => money(row.amount_paid, row.allocation?.currency || row.suggested_currency || "") },
          { key: "tuition", label: "Tuition allocated", accessor: (row) => row.allocation?.tuition_amount || "Review required", render: (row) => row.allocation ? money(row.allocation.tuition_amount, row.allocation.currency) : <span className="font-medium text-amber-700">Review required</span> },
        ]} actions={(row) => [
          ...(row.allocation ? [{ label: "Allocation & refunds", onClick: () => setExtra({ kind: "collection", title: "Receipt · " + row.receipt_number, row }) }] : can("payroll.allocate_collections") ? [{ label: "Review allocation", onClick: () => openForm("allocation", { row }) }] : []),
          ...(row.allocation && can("fees.refund") && positive(row.allocation.refundable_amount) ? [{ label: "Refund / reverse", onClick: () => openForm("refund", { row }) }] : []),
        ]}/>
      </div>}
      {section === "reports" && <PayrollReports report={workspace.report} filters={filters} can={can}/>}
    </>}
    {detail && <PayrollDetails record={detail} can={can} onAction={payrollAction} onClose={() => { setDetail(null); if (form?.inline) setForm(null); }} busy={busy} form={form?.inline ? form : null} onCloseForm={() => setForm(null)} onFormBusy={setBusy}/>}
    {profileDetail && <ProfileDetails key={profileDetail.profile.id} {...profileDetail} can={can} onForm={openForm} onPreview={preview} onOpenPayroll={(id) => showPayroll(id, true)} onClose={() => setProfileDetail(null)} busy={busy} inactive={Boolean(form)}/>}
    {extra && <Modal title={extra.title} onClose={() => setExtra(null)} wide={extra.kind === "collection"}>
      {extra.kind === "reconcile" && <><Panel title="Reconciliation of source records"><dl className="space-y-3 text-sm">{[["Stored net salary", extra.result.previous_net], ["Current calculation", extra.result.current.totals.net_payable], ["Corrections already requested", extra.result.corrections_recorded], ["Unadjusted difference", extra.result.unadjusted_difference]].map(([label, value]) => <div key={label} className="flex justify-between gap-4"><dt className="text-slate-500">{label}</dt><dd className="font-semibold">{money(value, extra.record.currency)}</dd></div>)}</dl></Panel><p className="text-sm leading-6 text-slate-600">The approved payroll remains unchanged. A correction is a separate adjustment in a later open period and requires approval.</p>{extra.result.unadjusted_difference !== "0.00" && can("payroll.correct") && <Button primary onClick={() => openForm("correction", { row: extra.record, difference: extra.result.unadjusted_difference })}>Request correction</Button>}</>}
      {extra.kind === "advance" && <><Panel title={"Advance #" + extra.row.id} description={extra.row.reason}><p className="text-lg font-semibold">{money(extra.row.amount, extra.row.currency)}</p><p className="mt-2 text-sm text-slate-600">Outstanding: {money(extra.row.balances.outstanding, extra.row.currency)} · Scheduled: {money(extra.row.balances.reserved, extra.row.currency)}</p></Panel><Table can={can} title="Recovery history" rows={extra.row.recoveries || []} columns={[{ key: "adjustment_date", label: "Payroll date" }, { key: "amount", label: "Recovery", render: (row) => money(row.amount, extra.row.currency) }, { key: "status", label: "Approval status" }, { key: "payroll_id", label: "Payroll" }]}/></>}
      {extra.kind === "collection" && <><Panel title={extra.row.student_name + " · " + extra.row.batch_name} description={extra.row.allocation.reason}><div className="grid gap-3 text-sm sm:grid-cols-2"><p>Collection date: {extra.row.allocation.collection_date}</p><p>Academic fee period: {extra.row.academic_month}/{extra.row.academic_year}</p><p>Tuition: {money(extra.row.allocation.tuition_amount, extra.row.allocation.currency)}</p><p>Other fees: {money(extra.row.allocation.other_amount, extra.row.allocation.currency)}</p><p>Refundable cash: {money(extra.row.allocation.refundable_amount, extra.row.allocation.currency)}</p><p>Refundable tuition: {money(extra.row.allocation.refundable_tuition, extra.row.allocation.currency)}</p></div></Panel><Table can={can} title="Refund and reversal history" rows={extra.row.allocation.adjustments || []} columns={[{ key: "adjustment_date", label: "Actual adjustment date" }, { key: "kind", label: "Type" }, { key: "amount", label: "Cash adjusted", render: (row) => money(row.amount, extra.row.allocation.currency) }, { key: "tuition_amount", label: "Tuition adjusted", render: (row) => money(row.tuition_amount, extra.row.allocation.currency) }, { key: "reason", label: "Reason" }]}/></>}
    </Modal>}
    {form && !form.inline && <PayrollForm key={form.title + form.endpoint} definition={form} onClose={() => setForm(null)} onBusyChange={setBusy}/>}
  </div>;
}
