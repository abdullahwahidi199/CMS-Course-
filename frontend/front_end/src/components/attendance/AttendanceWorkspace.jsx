import ValidatedForm from "../shared/ValidatedForm";
import ToastMessage from "../shared/ToastMessage";
import { useToastState } from "../../hooks/useToast.js";
import CreateFormSection from "../shared/CreateFormSection";
import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, ClipboardCheck, Clock3, RefreshCw, Users, X } from "lucide-react";
import instance from "../../api/axiosInstance";
import usePermissions from "../../hooks/usePermissions";
import { useCalendar } from "../../hooks/useCalendar";
import { formatApiError } from "../../utils/apiErrors";
import { formatBatchLabel } from "../../utils/batchLabel";
import PageHeader from "../shared/PageHeader";
import CalendarDatePicker from "../shared/CalendarDatePicker";
import AttendanceRegisterDialog from "./AttendanceRegisterDialog";
import { localDate, sessionLabel } from "./attendanceUtils";
import "./attendance-ui.css";

export default function AttendanceWorkspace({ teacher = false }) {
  const { hasPermission } = usePermissions();
  const calendar = useCalendar("attendance");
  const [options, setOptions] = useState({ batches: [], teachers: [] });
  const [form, setForm] = useState({ batch: "", date: localDate(), teacher: "", session_topic: "" });
  const [history, setHistory] = useState({ rows: [], count: 0, page: 1 });
  const [historyLoading, setHistoryLoading] = useState(true);
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [, setNotice] = useToastState();
  const [register, setRegister] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const opening = useRef(false);
  const historyRequest = useRef(0);
  const canCreate = hasPermission("attendance.create");
  const permissions = { mark: hasPermission("attendance.mark"), approve: hasPermission("attendance.approve"), lock: hasPermission("attendance.manage"), export: hasPermission("attendance.export") };

  const loadHistory = useCallback(async (page = 1) => {
    const requestId = ++historyRequest.current;
    setHistoryLoading(true);
    try {
      const { data } = await instance.get("/attendance-sessions/", { params: { page, page_size: 10 } });
      if (requestId === historyRequest.current) setHistory({ rows: Array.isArray(data) ? data : data.results || [], count: data.count ?? data.length, page });
    } finally {
      if (requestId === historyRequest.current) setHistoryLoading(false);
    }
  }, []);
  const refresh = useCallback(async () => {
    setError("");
    const results = await Promise.allSettled([
      instance.get("/attendance-sessions/workspace-options/").then(({ data }) => {
        setOptions(data);
        setForm((current) => ({ ...current, batch: current.batch || (data.batches.length === 1 || teacher ? String(data.batches[0]?.id || "") : "") }));
      }),
      loadHistory(1),
      instance.get("/attendance-sessions/dashboard/").then(({ data }) => setDashboard(data)),
    ]);
    const failure = results.find((result) => result.status === "rejected");
    if (failure) setError(formatApiError(failure.reason.response?.data, "Some attendance data could not be loaded. Please refresh."));
    setLoading(false);
  }, [loadHistory, teacher]);
  useEffect(() => { refresh(); }, [refresh]);

  const openRegister = async (event, existingId) => {
    event?.preventDefault();
    if (opening.current) return;
    opening.current = true;
    const token = Date.now();
    setNotice("");
    setRegister({ token, loading: true });
    try {
      const { data } = existingId
        ? await instance.get(`/attendance-sessions/${existingId}/`)
        : await instance.post("/attendance-sessions/open/", { ...form, teacher: form.teacher || null });
      setRegister((current) => current?.token === token ? { token, session: data } : current);
      if (!existingId) setCreateOpen(false);
    } catch (err) {
      setRegister((current) => current?.token === token ? { token, error: formatApiError(err.response?.data, "Could not open this register. Try again.") } : current);
    } finally { opening.current = false; }
  };
  const onSaved = async (session, message) => {
    setNotice(message);
    const results = await Promise.allSettled([
      loadHistory(history.page),
      instance.get("/attendance-sessions/dashboard/").then(({ data }) => setDashboard(data)),
    ]);
    if (results.some((result) => result.status === "rejected")) setError("Attendance was saved. Refresh to update the page summary.");
  };
  const setField = (field, value) => setForm((current) => ({ ...current, [field]: value }));
  const pageCount = Math.max(1, Math.ceil(history.count / 10));
  const dateLabel = (session) => session.calendar_type ? session.date : calendar.formatDate(session.date);
  const summaries = [
    { label: "Students marked", value: dashboard?.today_total, icon: <Users size={18} />, color: "neutral" },
    { label: "Present", value: dashboard?.present, icon: <Check size={18} />, color: "present" },
    { label: "Absent", value: dashboard?.absent, icon: <X size={18} />, color: "absent" },
    { label: "Late", value: dashboard?.late, icon: <Clock3 size={18} />, color: "late" },
  ];

  return <div className="att-workspace">
    <PageHeader title="Attendance" description="A clear register. A quicker roll call." actions={<button type="button" className="att-button att-button-quiet" onClick={refresh} disabled={loading || historyLoading} aria-label="Refresh attendance"><RefreshCw size={15} /> Refresh</button>} />
    {error && <ToastMessage message={error} type="error" />}

    <div className="att-overview-heading"><span className="att-eyebrow">Today at a glance</span><span>{calendar.formatDate(localDate())}</span></div>
    <div className="att-summary-grid">{summaries.map(({ label, value, icon, color }) => <div key={label} className={`att-summary att-tone-${color}`}><span className="att-summary-icon">{icon}</span><div><span className="att-summary-label">{label}</span><strong>{value ?? "\u2014"}</strong></div></div>)}</div>

    {canCreate && <CreateFormSection className={`att-create-section ${createOpen ? "is-open" : ""}`} label="Take attendance" open={createOpen} onOpenChange={setCreateOpen}><section className="att-launcher">
      <div className="att-section-intro"><span className="att-intro-icon"><ClipboardCheck size={21} /></span><div><h2>Take attendance</h2><p>Choose a class and date to open its register.</p></div></div>
      <ValidatedForm onSubmit={openRegister}>
        <div className="att-launch-fields">
          <label className="att-field att-class-field"><span>Class / batch</span><span className="att-select-control"><select required value={form.batch} disabled={loading} onChange={(event) => setField("batch", event.target.value)}><option value="">Select a class</option>{options.batches.map((batch) => <option key={batch.id} value={batch.id}>{formatBatchLabel(batch)}</option>)}</select><ChevronDown size={15} aria-hidden="true" /></span></label>
          <div className="att-field"><label htmlFor="attendance-date">Session date</label><CalendarDatePicker id="attendance-date" module="attendance" value={form.date} onChange={(value) => setField("date", value)} required /></div>
          <button type="submit" className="att-button att-button-primary att-open-button" disabled={loading || !form.batch || !form.date}><span>Open register</span></button>
        </div>
        <details className="att-session-details"><summary>Session details <span>Optional</span></summary><div className="att-detail-fields">{!teacher && <label className="att-field"><span>Teacher</span><span className="att-select-control"><select value={form.teacher} onChange={(event) => setField("teacher", event.target.value)}><option value="">Not specified</option>{options.teachers.map((row) => <option key={row.id} value={row.id}>{row.full_name}</option>)}</select><ChevronDown size={15} aria-hidden="true" /></span></label>}<label className="att-field"><span>Session topic</span><input maxLength={200} value={form.session_topic} onChange={(event) => setField("session_topic", event.target.value)} placeholder="e.g. Unit 4 - Conversation" /></label></div></details>
      </ValidatedForm>
      {!loading && !options.batches.length && <p className="att-muted">No active classes are available. {teacher ? "Ask your administrator to assign a class." : "Add an active class to take attendance."}</p>}
    </section></CreateFormSection>}

    <section className="att-history">
      <div className="att-history-heading"><div><h2>Recent registers</h2><p>Resume a roll call or review saved attendance.</p></div><span className="att-count-badge">{history.count} {history.count === 1 ? "session" : "sessions"}</span></div>
      <div className="att-history-list" aria-busy={historyLoading}>
        {!loading && history.rows.length > 0 && <div className="att-history-columns" aria-hidden="true"><span>Class / batch</span><span>Session date</span><span>Status</span><span>Attendance</span><span /></div>}
        {loading ? <div className="att-empty"><span className="att-spinner" />Loading registers...</div> : history.rows.length ? history.rows.map((session) => <button type="button" key={session.id} className="att-history-row" onClick={(event) => openRegister(event, session.id)}>
          <span className="att-history-class"><span className="att-history-calendar"><CalendarDays size={16} aria-hidden="true" /></span><span className="att-history-identity"><strong>{formatBatchLabel(session)}</strong>{session.teacher_name && <span className="att-history-teacher">{session.teacher_name}</span>}<span className="att-history-mobile-date">{dateLabel(session)}{session.teacher_name ? ` \u00b7 ${session.teacher_name}` : ""}</span></span></span>
          <span className="att-history-date">{dateLabel(session)}</span>
          <span className={`att-session-badge att-session-${session.status}`}>{sessionLabel(session.status)}</span>
          <span className="att-history-counts"><span className="att-text-present" title="Present">{session.present_count ?? 0} P</span><span className="att-text-absent" title="Absent">{session.absent_count ?? 0} A</span><span className="att-text-late" title="Late">{session.late_count ?? 0} L</span></span><ChevronRight className="att-history-arrow" size={17} />
        </button>) : <div className="att-empty"><ClipboardCheck size={29} /><strong>Your registers will appear here</strong><span>Open a class register to start taking attendance.</span></div>}
      </div>
      {pageCount > 1 && <div className="att-pagination"><span>Page {history.page} of {pageCount}</span><div><button className="att-button att-button-quiet" aria-label="Previous page" disabled={historyLoading || history.page === 1} onClick={() => loadHistory(history.page - 1).catch(() => setError("Could not load the previous page."))}><ChevronLeft size={16} /></button><button className="att-button att-button-quiet" aria-label="Next page" disabled={historyLoading || history.page >= pageCount} onClick={() => loadHistory(history.page + 1).catch(() => setError("Could not load the next page."))}><ChevronRight size={16} /></button></div></div>}
    </section>
    {register && <AttendanceRegisterDialog key={register.token} source={register} permissions={permissions} onClose={() => setRegister(null)} onSaved={onSaved} />}
  </div>;
}
