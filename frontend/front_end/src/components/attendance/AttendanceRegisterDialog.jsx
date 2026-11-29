import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, CheckCheck, ChevronDown, Clock3, Download, LockKeyhole, Search, ShieldCheck, Undo2, Users, X } from "lucide-react";
import instance from "../../api/axiosInstance";
import { useCalendar } from "../../hooks/useCalendar";
import { formatApiError } from "../../utils/apiErrors";
import { formatBatchLabel } from "../../utils/batchLabel";
import { MAIN_STATUSES, OTHER_STATUSES, changedRecords, countRecords, downloadRegister, draftRecords, sessionLabel, statusLabel, visibleRecords } from "./attendanceUtils";

export default function AttendanceRegisterDialog({ source, permissions, onClose, onSaved }) {
  const dialog = useRef(null);
  const pending = useRef(false);
  const headingId = useId();
  const calendar = useCalendar("attendance");
  const [session, setSession] = useState(source.session || null);
  const [records, setRecords] = useState(() => draftRecords(source.session?.records));
  const [baseline, setBaseline] = useState(() => draftRecords(source.session?.records));
  const [undo, setUndo] = useState(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [confirm, setConfirm] = useState("");
  const counts = useMemo(() => countRecords(records), [records]);
  const changes = useMemo(() => changedRecords(records, baseline), [records, baseline]);
  const dirty = changes.length > 0;
  const complete = records.length > 0 && counts.unmarked === 0;
  const locked = session?.status === "locked";
  const editable = permissions.mark && !locked;
  const shown = useMemo(() => visibleRecords(records, search, filter), [records, search, filter]);
  const marked = records.length - counts.unmarked;

  useEffect(() => {
    if (source.session) {
      setSession(source.session);
      const rows = draftRecords(source.session.records);
      setRecords(rows);
      setBaseline(rows);
    }
  }, [source.session]);
  useEffect(() => {
    const element = dialog.current;
    const previousOverflow = document.body.style.overflow;
    element.showModal();
    document.body.style.overflow = "hidden";
    return () => { element.close(); document.body.style.overflow = previousOverflow; };
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const requestClose = () => { if (!pending.current) dirty ? setConfirm("discard") : onClose(); };
  const updateStatus = (id, status) => {
    if (!editable || pending.current) return;
    setUndo(records);
    setRecords((current) => current.map((row) => row.id === id ? { ...row, status } : row));
    setFeedback("");
  };
  const fillPresent = () => {
    setUndo(records);
    setRecords((current) => current.map((row) => row.status ? row : { ...row, status: "present" }));
    setFeedback("Remaining students marked present. You can undo this change.");
  };
  const adoptSaved = (data, message) => {
    const rows = draftRecords(data.records);
    setSession(data); setRecords(rows); setBaseline(rows); setUndo(null);
    setFeedback(message);
    onSaved(data, message);
  };
  const persist = async (action = "save") => {
    if (pending.current || !complete) return;
    pending.current = true; setBusy(action); setError(""); setConfirm("");
    try {
      if (dirty) {
        const { data } = await instance.post(`/attendance-sessions/${session.id}/mark/`, { records: changes });
        adoptSaved(data, "Attendance saved successfully.");
      }
      if (action !== "save") {
        const { data } = await instance.post(`/attendance-sessions/${session.id}/${action}/`);
        adoptSaved(data, action === "lock" ? "Register locked. Attendance is now read only." : "Attendance approved.");
      } else onClose();
    } catch (err) {
      setError(formatApiError(err.response?.data, "Could not save attendance. Your selections are still here. Try again."));
    } finally { pending.current = false; setBusy(""); }
  };
  const filters = [{ value: "all", label: "All students", count: records.length }, { value: "unmarked", label: "Unmarked", count: counts.unmarked }, ...MAIN_STATUSES.map((s) => ({ ...s, count: counts[s.value] }))];

  return <dialog ref={dialog} className="att-dialog" aria-labelledby={headingId} onCancel={(event) => { event.preventDefault(); confirm ? setConfirm("") : requestClose(); }} onClick={(event) => { if (event.target === dialog.current) { const bounds = dialog.current.getBoundingClientRect(); if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) requestClose(); } }}>
    <div className="att-register"><div className="att-register-content" inert={Boolean(confirm)}>
      <header className="att-register-header"><div className="att-register-title"><span className="att-eyebrow">Attendance register</span><h2 id={headingId}>{session ? formatBatchLabel(session) : "Opening register"}</h2><p>{session ? `${session.calendar_type ? session.date : calendar.formatDate(session.date)}${session.teacher_name ? ` \u00b7 ${session.teacher_name}` : ""}` : "Getting your students ready..."}</p></div><div className="att-register-header-actions">{session && <span className={`att-session-badge att-session-${session.status}`}>{locked && <LockKeyhole size={11} />}{sessionLabel(session.status)}</span>}<button type="button" autoFocus className="att-icon-button" aria-label="Close attendance register" onClick={requestClose} disabled={Boolean(busy)}><X size={20} /></button></div></header>
      {!session ? <div className="att-register-loading" role={source.error ? "alert" : "status"}>{source.error ? <><span className="att-alert att-alert-error">{source.error}</span><button className="att-button att-button-quiet" onClick={onClose}>Close</button></> : <><span className="att-spinner" /><span>Loading your register...</span></>}</div> : <>
        <div className="att-register-overview"><div className="att-register-progress"><div><span><strong>{marked}</strong> of {records.length} marked</span><span>{complete ? "Ready to save" : `${counts.unmarked} remaining`}</span></div><div className="att-progress-track" role="progressbar" aria-label="Students marked" aria-valuenow={marked} aria-valuemin={0} aria-valuemax={records.length || 1}><span style={{ width: `${records.length ? marked / records.length * 100 : 0}%` }} /></div></div><div className="att-register-totals">{MAIN_STATUSES.map(({ value, label }) => <span key={value} className={`att-total att-tone-${value}`}><i /><strong>{counts[value]}</strong>{label}</span>)}</div></div>
        <div className="att-register-tools"><label className="att-search"><Search size={16} /><input aria-label="Search students or father names" placeholder="Search student or father name..." value={search} onChange={(event) => setSearch(event.target.value)} />{search && <button className="att-search-clear" aria-label="Clear search" onClick={() => setSearch("")}><X size={14} /></button>}</label><div className="att-bulk-actions">{editable && <button className="att-button att-button-soft" onClick={fillPresent} disabled={!counts.unmarked || Boolean(busy)} title="Only unmarked students will be changed"><CheckCheck size={15} /><span>Fill remaining present</span></button>}{undo && editable && <button className="att-icon-button" title="Undo last change" aria-label="Undo last change" disabled={Boolean(busy)} onClick={() => { setRecords(undo); setUndo(null); setFeedback("Last change undone."); }}><Undo2 size={16} /></button>}{permissions.export && <button className="att-icon-button" title="Export saved register" aria-label="Export saved register" disabled={dirty || Boolean(busy)} onClick={() => downloadRegister(session, records)}><Download size={16} /></button>}</div></div>
        <div className="att-filter-tabs" aria-label="Filter students">{filters.map(({ value, label, count }) => <button key={value} className={filter === value ? "is-active" : ""} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}<span>{count}</span></button>)}</div>
        {(error || feedback || locked) && <div className={`att-register-message ${error ? "att-message-error" : ""}`} role={error ? "alert" : "status"}>{error || feedback || "This register is locked. Saved attendance is read only."}</div>}
        <div className="att-roster-head" aria-hidden="true"><span>Student</span><span>Father name</span><span>Status <small>P = Present &#183; A = Absent &#183; L = Late</small></span></div>
        <div className="att-roster" aria-label="Student attendance" aria-busy={Boolean(busy)}>
          {shown.length ? shown.map((row) => <div key={row.id} className={`att-student-row ${!row.status ? "att-unmarked-row" : ""}`}><div className="att-student-name"><strong>{row.student_name}</strong><span className="att-mobile-father"><span>Father:</span> {row.guardian_name || "\u2014"}</span></div><div className="att-father-name">{row.guardian_name || "\u2014"}</div><div className="att-status-controls" role="group" aria-label={`Attendance for ${row.student_name}`}>
            {MAIN_STATUSES.map(({ value, label, short }) => <button key={value} type="button" className={`att-status-button att-status-${value} ${row.status === value ? "is-selected" : ""}`} aria-label={`${label}: ${row.student_name}`} aria-pressed={row.status === value} title={label} disabled={!editable || Boolean(busy)} onClick={() => updateStatus(row.id, value)}><span className="att-status-full">{label}</span><span className="att-status-short" aria-hidden="true">{short}</span>{row.status === value && <Check className="att-status-check" size={12} />}</button>)}
            <label className={`att-other-status ${OTHER_STATUSES.some((s) => s.value === row.status) ? "has-selection" : ""}`} title="Holiday"><span aria-hidden="true">{OTHER_STATUSES.some((s) => s.value === row.status) ? statusLabel(row.status) : "\u00b7\u00b7\u00b7"}</span><ChevronDown size={10} aria-hidden="true" /><select aria-label={`Other status: ${row.student_name}`} value={OTHER_STATUSES.some((s) => s.value === row.status) ? row.status : ""} disabled={!editable || Boolean(busy)} onChange={(event) => updateStatus(row.id, event.target.value)}><option value="" disabled>Other status</option>{OTHER_STATUSES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}</select></label>
          </div></div>) : <div className="att-empty"><Users size={26} /><strong>{records.length ? "No matching students" : "No students in this register"}</strong><span>{records.length ? "Try another name or switch the filter." : "Add active students to this class, then reopen the register."}</span>{records.length > 0 && <button className="att-button att-button-quiet" onClick={() => { setSearch(""); setFilter("all"); }}>Show all students</button>}</div>}
        </div>
        <footer className="att-register-footer"><div className="att-save-state"><span className={`att-save-dot ${dirty ? "is-dirty" : ""}`} /><span>{busy ? "Saving attendance..." : dirty ? `${changes.length} unsaved ${changes.length === 1 ? "change" : "changes"}` : counts.unmarked ? "Register not yet completed" : "All changes saved"}<small>{!complete && records.length ? "Mark every student to finish." : locked ? "Locked register" : "Your selections are saved when you finish."}</small></span></div><div className="att-footer-actions">{!locked && permissions.approve && session.status !== "approved" && <button className="att-button att-button-quiet att-approve-button" disabled={!complete || Boolean(busy) || (dirty && !editable)} onClick={() => persist("approve")}><ShieldCheck size={15} />Approve</button>}{!locked && permissions.lock && <button className="att-button att-button-quiet att-lock-button" aria-label="Lock register" title="Lock register" disabled={!complete || Boolean(busy) || (dirty && !editable)} onClick={() => setConfirm("lock")}><LockKeyhole size={15} /></button>}{editable ? <button className="att-button att-button-primary att-save-button" disabled={Boolean(busy) || (!complete && dirty) || (!complete && records.length > 0)} onClick={() => dirty ? persist("save") : onClose()}>{busy ? <span className="att-spinner" /> : <Check size={16} />}{dirty ? "Save & close" : "Done"}</button> : <button className="att-button att-button-primary" onClick={onClose} disabled={Boolean(busy)}>Done</button>}</div></footer>
      </>}
      </div>{confirm && <div className="att-confirm-backdrop"><section className="att-confirm" role="alertdialog" aria-modal="true" aria-labelledby={`${headingId}-confirm`}><span className={`att-confirm-icon ${confirm === "lock" ? "" : "att-confirm-warning"}`}>{confirm === "lock" ? <LockKeyhole size={23} /> : <Undo2 size={23} />}</span><h3 id={`${headingId}-confirm`}>{confirm === "lock" ? "Lock this register?" : "Discard unsaved changes?"}</h3><p>{confirm === "lock" ? "Your selections will be saved and the register will become read only. Review every student before locking." : "Your latest selections have not been saved. Keep editing to finish your roll call."}</p><div><button autoFocus className="att-button att-button-quiet" onClick={() => setConfirm("")}>{confirm === "lock" ? "Keep reviewing" : "Keep editing"}</button><button className={`att-button ${confirm === "lock" ? "att-button-primary" : "att-button-danger"}`} onClick={() => confirm === "lock" ? persist("lock") : onClose()}>{confirm === "lock" ? "Save & lock" : "Discard changes"}</button></div></section></div>}
    </div>
  </dialog>;
}
