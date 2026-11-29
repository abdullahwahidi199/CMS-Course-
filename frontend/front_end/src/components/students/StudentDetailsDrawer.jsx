import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle, BookOpen, CalendarCheck2, CheckCircle2, ChevronLeft,
  ChevronRight, ClipboardList, CreditCard, GraduationCap, History,
  LayoutDashboard, Phone, RefreshCcw, UserRound, Wallet, X,
} from "lucide-react";
import { useCalendar } from "../../hooks/useCalendar";
import { formatBatchLabel } from "../../utils/batchLabel";
import { formatBillingPeriod } from "../../utils/billingPeriod";
import StudentAttendanceCalendar from "./StudentAttendanceCalendar.jsx";
import { attendanceBatchOptions, attendanceForBatch, attendanceStatus } from "./studentAttendanceCalendar.js";
import "./student-details.css";

const tabs = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "enrollments", label: "Enrollments", icon: GraduationCap },
  { id: "billing", label: "Billing", icon: CreditCard },
  { id: "attendance", label: "Attendance", icon: CalendarCheck2 },
  { id: "academics", label: "Academics", icon: BookOpen },
  { id: "history", label: "History", icon: History },
];
const money = (value) => Number(value || 0).toLocaleString(undefined, {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
});
const label = (value) => String(value || "Unknown").replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
const statusTone = (value) => {
  if (["active", "present", "paid", "passed", "completed", "graded", "approved"].includes(value)) return "success";
  if (["absent", "failed", "overdue", "cancelled", "inactive"].includes(value)) return "danger";
  if (["late", "partial", "partially_paid", "pending", "draft"].includes(value)) return "warning";
  return "neutral";
};

function StatusBadge({ value, children }) {
  return <span className={`sd-badge sd-badge-${statusTone(value)}`}>{children || label(value)}</span>;
}

function DetailCard({ title, icon: Icon, count, children, className = "" }) {
  return <section className={`sd-card ${className}`}>
    <header className="sd-card-heading">
      <h3>{Icon && <Icon size={17} aria-hidden="true" />}{title}</h3>
      {count !== undefined && <span className="sd-count">{count} {count === 1 ? "record" : "records"}</span>}
    </header>
    {children}
  </section>;
}

function InfoList({ items }) {
  return <dl className="sd-info-list">{items.map(([title, value]) =>
    <div key={title}><dt>{title}</dt><dd>{value || <span className="sd-muted">Not provided</span>}</dd></div>,
  )}</dl>;
}

function Metric({ icon: Icon, title, value, helper, tone = "" }) {
  return <div className={`sd-metric ${tone}`}>
    <span className="sd-metric-icon" aria-hidden="true">{Icon && <Icon size={18} />}</span>
    <div><p>{title}</p><strong>{value}</strong><small>{helper}</small></div>
  </div>;
}

function RecordTable({ title, icon, rows = [], columns, empty, description }) {
  const [page, setPage] = useState(1);
  const pageSize = 8;
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(page, pages);
  const start = (currentPage - 1) * pageSize;
  return <DetailCard title={title} icon={icon} count={rows.length}>
    {!rows.length ? <div className="sd-empty"><ClipboardList size={24} aria-hidden="true" /><strong>{empty}</strong><p>{description}</p></div> : <>
      <div className="sd-table-scroll" role="region" aria-label={title} tabIndex={0}>
        <table aria-label={title}>
          <thead><tr>{columns.map((column) => <th scope="col" key={column.key} className={column.numeric ? "sd-numeric" : ""}>{column.label}</th>)}</tr></thead>
          <tbody>{rows.slice(start, start + pageSize).map((row, index) => <tr key={row.id ?? index}>
            {columns.map((column) => <td key={column.key} className={column.numeric ? "sd-numeric" : ""}>
              {column.render ? column.render(row) : (row[column.key] ?? "—")}
            </td>)}
          </tr>)}</tbody>
        </table>
      </div>
      {pages > 1 && <footer className="sd-pagination">
        <span aria-live="polite">{start + 1}–{Math.min(start + pageSize, rows.length)} of {rows.length}</span>
        <div><button type="button" className="sd-icon-button" disabled={currentPage === 1} aria-label={`Previous ${title.toLowerCase()} page`} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={16} /></button>
          <span>{currentPage} / {pages}</span>
          <button type="button" className="sd-icon-button" disabled={currentPage === pages} aria-label={`Next ${title.toLowerCase()} page`} onClick={() => setPage(currentPage + 1)}><ChevronRight size={16} /></button></div>
      </footer>}
    </>}
  </DetailCard>;
}

export default function StudentDetailsDrawer({ detail, loading, error, onClose, onRetry, onManageBatches }) {
  const [activeTab, setActiveTab] = useState("overview");
  const dialog = useRef(null);
  const closeButton = useRef(null);
  const content = useRef(null);
  const closeRef = useRef(onClose);
  const tabRefs = useRef({});
  const id = useId();
  const calendar = useCalendar("students");
  const student = detail.student;
  const currentEnrollments = student?.current_enrollments || [];
  const enrollments = [...currentEnrollments, ...(student?.previous_enrollments || [])];
  const defaultBatch = attendanceBatchOptions(student)[0];
  const attendance = attendanceForBatch(student?.attendances, defaultBatch?.id);
  const present = attendance.filter((row) => attendanceStatus(row) === "present").length;
  const late = attendance.filter((row) => attendanceStatus(row) === "late").length;
  const absent = attendance.filter((row) => attendanceStatus(row) === "absent").length;
  const total = (field) => detail.invoices.reduce((sum, row) => sum + Number(row[field] || 0), 0);
  const outstanding = total("balance");
  const paid = total("paid_amount");
  const charges = total("final_amount");
  const discounts = total("discount");
  const initials = (student?.name || "Student").trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  const studentStatus = student?.is_archived ? "archived" : student?.is_active === false ? "inactive" : "active";
  const date = (key, title) => ({
    key, label: title,
    render: (row) => row[key] ? (row.calendar_type ? row[key] : calendar.formatDate(row[key])) : "—",
  });
  const amount = (key, title) => ({ key, label: title, numeric: true, render: (row) => money(row[key]) });
  const status = { key: "status", label: "Status", render: (row) => <StatusBadge value={row.status} /> };
  const contact = (value, kind) => value ? <a href={`${kind}:${value}`}>{value}</a> : null;

  useEffect(() => { closeRef.current = onClose; }, [onClose]);
  useEffect(() => {
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    const root = document.getElementById("root");
    const previousInert = root?.inert;
    document.body.style.overflow = "hidden";
    if (root) root.inert = true;
    closeButton.current?.focus({ preventScroll: true });
    const handleKey = (event) => {
      if (event.key === "Escape") { event.preventDefault(); closeRef.current(); return; }
      if (event.key !== "Tab" || !dialog.current?.contains(document.activeElement)) return;
      const focusable = [...dialog.current.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]')].filter((element) => element.getClientRects().length);
      const first = focusable[0];
      const last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.body.style.overflow = previousOverflow;
      if (root) root.inert = previousInert;
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, []);

  const selectTab = (next) => {
    setActiveTab(next);
    if (content.current) content.current.scrollTop = 0;
  };
  const navigateTabs = (event, index) => {
    let next;
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    else return;
    event.preventDefault();
    selectTab(tabs[next].id);
    tabRefs.current[tabs[next].id]?.focus();
    tabRefs.current[tabs[next].id]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  return createPortal(
    <div className="sd-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="student-details" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`} ref={dialog}>
        <header className="sd-header">
          <div className="sd-topline"><span><UserRound size={15} aria-hidden="true" />Student details</span>
            <button type="button" ref={closeButton} className="sd-icon-button" onClick={onClose} aria-label="Close student details"><X size={20} /></button></div>
          <div className="sd-identity">
            <span className="sd-avatar" aria-hidden="true">{initials}</span>
            <div className="sd-identity-copy"><div className="sd-name"><h2 id={`${id}-title`}>{student?.name || "Student details"}</h2>{student && <StatusBadge value={studentStatus} />}</div>
              <p id={`${id}-description`}>Student ID <strong>{student?.student_number_display || student?.student_number || "—"}</strong><span aria-hidden="true">·</span>Roll no. <strong>{student?.role_number || "—"}</strong></p>
              {currentEnrollments.length > 0 && <p className="sd-current-class"><GraduationCap size={14} aria-hidden="true" />{formatBatchLabel(currentEnrollments[0])}{currentEnrollments.length > 1 && <span>+{currentEnrollments.length - 1} more</span>}</p>}
            </div>
          </div>
        </header>

        <div className="sd-tabs" role="tablist" aria-label="Student detail sections">
          {tabs.map(({ id: tab, label: title, icon: Icon }, index) => <button
            key={tab} ref={(element) => { tabRefs.current[tab] = element; }}
            type="button" role="tab" id={`${id}-tab-${tab}`} aria-selected={activeTab === tab}
            aria-controls={`${id}-panel-${tab}`} tabIndex={activeTab === tab ? 0 : -1}
            onClick={() => selectTab(tab)} onKeyDown={(event) => navigateTabs(event, index)}
          >{Icon && <Icon size={16} aria-hidden="true" />}{title}</button>)}
        </div>

        <div className="sd-content" ref={content} aria-busy={loading}>
          {loading ? <div className="sd-loading" role="status"><span className="sr-only">Loading student details</span><div /><div /><div /></div>
            : error ? <div className="sd-error" role="alert"><AlertCircle size={28} aria-hidden="true" /><h3>Could not load student details</h3><p>{error}</p><button type="button" className="sd-button" onClick={onRetry}><RefreshCcw size={16} />Try again</button></div>
            : student ? <>
              {tabs.map(({ id: tab }) => <div key={tab} role="tabpanel" id={`${id}-panel-${tab}`} aria-labelledby={`${id}-tab-${tab}`} hidden={activeTab !== tab} tabIndex={0} className="sd-tab-panel">
                {tab === "overview" && <div className="sd-stack">
                  <div className="sd-section-intro"><h3>At a glance</h3><p>Profile, current classes, and a quick look at progress.</p></div>
                  <div className="sd-metrics">
                    <Metric icon={Wallet} title="Outstanding balance" value={money(outstanding)} helper={outstanding > 0 ? "Remaining on recorded invoices" : detail.invoices.length ? "All recorded invoices settled" : "No invoices recorded"} tone={outstanding > 0 ? "is-warning" : ""} />
                    <Metric icon={CheckCircle2} title="Total paid" value={money(paid)} helper={`${detail.payments.length} recorded payments`} tone="is-success" />
                    <Metric icon={CalendarCheck2} title="Attendance" value={attendance.length ? `${present} / ${attendance.length}` : "—"} helper={attendance.length ? `Present · ${late} late · ${absent} absent` : "No attendance recorded"} />
                  </div>
                  <div className="sd-overview-grid">
                    <DetailCard title="Personal information" icon={UserRound}>
                      <InfoList items={[["Full name", student.name], ["Guardian name", student.f_name], ["Enrolled on", student.enrollment_date ? date("enrollment_date").render(student) : null], ["Account", student.username]]} />
                    </DetailCard>
                    <DetailCard title="Contact information" icon={Phone}>
                      <InfoList items={[["Student phone", contact(student.phone, "tel")], ["Guardian phone", contact(student.parent_mobile_number, "tel")], ["Email address", contact(student.email, "mailto")], ["Address", student.address]]} />
                    </DetailCard>
                  </div>
                  <DetailCard title="Current classes" icon={GraduationCap} count={currentEnrollments.length}>
                    {currentEnrollments.length ? <div className="sd-class-list">{currentEnrollments.map((enrollment, index) =>
                      <div className="sd-class-row" key={enrollment.id ?? index}><span className="sd-class-icon"><BookOpen size={19} aria-hidden="true" /></span><div><strong>{enrollment.course_name || "Course"}</strong><p>{formatBatchLabel(enrollment)}</p></div><StatusBadge value={enrollment.status} /></div>,
                    )}</div> : <div className="sd-empty"><GraduationCap size={24} aria-hidden="true" /><strong>No current enrollments</strong><p>Class details will appear when this student is enrolled.</p></div>}
                  </DetailCard>
                </div>}

                {tab === "enrollments" && <div className="sd-stack">
                  <div className="sd-section-intro"><h3>Enrollments</h3><p>{currentEnrollments.length} current · {student.previous_enrollments?.length || 0} previous</p></div>
                  {onManageBatches && <button type="button" className="sd-button" onClick={onManageBatches}><GraduationCap size={16} />Manage batches</button>}
                  <RecordTable title="Classes & batches" icon={GraduationCap} rows={enrollments} empty="No enrollments yet" description="Current and previous class enrollments will appear here." columns={[
                    { key: "course_name", label: "Course" }, { key: "batch_name", label: "Batch", render: (row) => formatBatchLabel(row) },
                    date("enrollment_date", "Enrolled"), date("completed_date", "Completed"), status,
                  ]} />
                </div>}

                {tab === "billing" && <div className="sd-stack">
                  <div className="sd-section-intro"><h3>Billing & payments</h3><p>Fees, receipts, and the student's transaction ledger.</p></div>
                  <div className="sd-billing-totals">{[["Charges", charges], ["Discounts", discounts], ["Paid", paid], ["Outstanding", outstanding]].map(([title, value]) => <div key={title}><span>{title}</span><strong>{money(value)}</strong></div>)}</div>
                  <RecordTable title="Invoices & fees" icon={CreditCard} rows={detail.invoices} empty="No invoices yet" description="Issued fees and outstanding balances will appear here." columns={[
                    { key: "invoice_number", label: "Invoice" }, { key: "enrollment_label", label: "Class" },
                    { key: "period", label: "Period", render: formatBillingPeriod },
                    amount("final_amount", "Amount"), amount("discount", "Discount"), amount("paid_amount", "Paid"), amount("balance", "Balance"), status,
                  ]} />
                  <RecordTable title="Payments" icon={Wallet} rows={detail.payments} empty="No payments recorded" description="Receipts will appear here when a payment is recorded." columns={[
                    { key: "receipt_number", label: "Receipt" }, { key: "invoice_number", label: "Invoice" },
                    date("payment_date", "Date"), { key: "payment_method", label: "Method", render: (row) => label(row.payment_method) }, amount("amount_paid", "Amount"),
                  ]} />
                  <RecordTable title="Transaction ledger" icon={ClipboardList} rows={detail.ledger} empty="No transactions yet" description="Charges, credits, and running balances will appear here." columns={[
                    date("transaction_date", "Date"), { key: "transaction_type", label: "Type", render: (row) => label(row.transaction_type) },
                    { key: "reference_number", label: "Reference" }, amount("debit", "Debit"), amount("credit", "Credit"), amount("balance", "Balance"),
                  ]} />
                </div>}

                {tab === "attendance" && <StudentAttendanceCalendar student={student} />}

                {tab === "academics" && <div className="sd-stack">
                  <div className="sd-section-intro"><h3>Academic progress</h3><p>Exam marks, assessment results, and assignment submissions.</p></div>
                  <RecordTable title="Exam marks" icon={BookOpen} rows={student.marks || []} empty="No exam marks yet" description="Saved exam results will appear here." columns={[
                    { key: "className", label: "Batch", render: (row) => row.batch_name ? formatBatchLabel(row) : row.className || "-" }, { key: "exam_type", label: "Exam" }, { key: "marks_obtained", label: "Marks", numeric: true }, { key: "total_marks", label: "Total", numeric: true }, status,
                  ]} />
                  <RecordTable title="Assessment results" icon={ClipboardList} rows={detail.assessmentResults} empty="No assessment results yet" description="Grades and percentages will appear when assessments are marked." columns={[
                    { key: "assessment_title", label: "Assessment" }, { key: "course_name", label: "Course" },
                    { key: "batch_name", label: "Batch", render: (row) => formatBatchLabel(row) },
                    { key: "marks_obtained", label: "Marks", numeric: true }, { key: "percentage", label: "Percentage", numeric: true, render: (row) => row.percentage != null ? `${row.percentage}%` : "—" }, { key: "grade", label: "Grade" },
                  ]} />
                  <RecordTable title="Assignments & submissions" icon={ClipboardList} rows={detail.submissions} empty="No submissions yet" description="Assignments, submission dates, and awarded marks will appear here." columns={[
                    { key: "assignment", label: "Assignment", render: (row) => row.assignment_title || row.assignment }, status, { key: "marks_obtained", label: "Marks", numeric: true }, date("submitted_at", "Submitted"),
                  ]} />
                </div>}

                {tab === "history" && <div className="sd-stack">
                  <div className="sd-section-intro"><h3>Promotion history</h3><p>Previous class moves and the people who recorded them.</p></div>
                  <RecordTable title="Promotions" icon={History} rows={detail.promotions} empty="No promotions recorded" description="Class changes will appear here when this student is promoted." columns={[
                    date("promotion_date", "Date"), { key: "old_class_name", label: "Previous batch", render: (row) => formatBatchLabel({ course_name: row.old_course_name, batch_name: row.old_class_name }) }, { key: "new_class_name", label: "New batch", render: (row) => formatBatchLabel({ course_name: row.new_course_name, batch_name: row.new_class_name }) }, { key: "promoted_by_username", label: "Promoted by" }, { key: "remarks", label: "Remarks" },
                  ]} />
                </div>}
              </div>)}
            </> : null}
        </div>
      </section>
    </div>,
    document.body,
  );
}

