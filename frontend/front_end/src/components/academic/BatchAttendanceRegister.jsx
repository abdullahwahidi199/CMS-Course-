import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, CalendarDays, ChevronLeft, ChevronRight, Download, FileSpreadsheet, RefreshCcw, X } from "lucide-react";
import instance from "../../api/axiosInstance";
import { useCalendar } from "../../hooks/useCalendar";
import { formatApiError } from "../../utils/apiErrors";
import { formatBatchLabel } from "../../utils/batchLabel";
import { buildRegisterRows, REGISTER_STATUSES } from "./batchRegisterUtils.js";
import { downloadRegisterCsv, downloadRegisterPdf } from "./batchRegisterExport.js";
import "./batch-attendance-register.css";

export default function BatchAttendanceRegister({ batch, onClose }) {
  const { calendar } = useCalendar("batches");
  const titleId = useId();
  const monthId = useId();
  const dialog = useRef(null);
  const closeButton = useRef(null);
  const closeRef = useRef(onClose);
  const [choice, setChoice] = useState({ calendar, key: "" });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [downloading, setDownloading] = useState("");
  const [exportError, setExportError] = useState("");
  const selectedMonth = choice.calendar === calendar ? choice.key : "";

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
      if (event.key !== "Tab" || !dialog.current) return;
      const items = [...dialog.current.querySelectorAll('button:not([disabled]), select:not([disabled]), [tabindex="0"]')].filter((element) => element.getClientRects().length);
      const first = items[0];
      const last = items.at(-1);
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
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    instance.get("/classes/" + batch.id + "/attendance-register/", {
      params: selectedMonth ? { month: selectedMonth } : {},
      signal: controller.signal,
    }).then((response) => {
      if (!controller.signal.aborted) setData(response.data);
    }).catch((failure) => {
      if (!controller.signal.aborted) setError(formatApiError(failure, "Could not load batch attendance."));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [batch.id, calendar, selectedMonth, refresh]);

  const rows = useMemo(() => buildRegisterRows(data?.students, data?.dates, data?.records), [data]);
  const months = data?.months || [];
  const currentKey = data?.month?.key || "";
  const monthIndex = months.findIndex((month) => month.key === currentKey);
  const chooseMonth = (key) => setChoice({ calendar, key });
  const recordedDays = new Set((data?.records || []).map((record) => record.date)).size;
  const monthLabel = data?.month?.label || "Monthly register";
  const download = async (format) => {
    setDownloading(format);
    setExportError("");
    try {
      if (format === "pdf") await downloadRegisterPdf(data);
      else downloadRegisterCsv(data);
    } catch (failure) {
      setExportError(formatApiError(failure.message, "Could not download attendance. Please try again."));
    } finally { setDownloading(""); }
  };

  return createPortal(
    <div className="bar-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialog} className="bar-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={titleId + "-description"}>
        <header className="bar-header">
          <span className="bar-header-icon"><CalendarDays size={22} aria-hidden="true" /></span>
          <div><h2 id={titleId}>Full batch attendance</h2><p>{formatBatchLabel(data?.batch || batch)}</p></div>
          <button ref={closeButton} type="button" className="bar-icon-button" onClick={onClose} aria-label="Close full attendance"><X size={20} /></button>
        </header>
        <div className="bar-toolbar">
          <div className="bar-month-control">
            <label htmlFor={monthId}>Attendance month</label>
            <div>
              <button type="button" className="bar-icon-button" aria-label="Previous attendance month" disabled={loading || Boolean(downloading) || monthIndex <= 0} onClick={() => chooseMonth(months[monthIndex - 1].key)}><ChevronLeft size={17} /></button>
              <select id={monthId} value={selectedMonth || currentKey} disabled={loading || Boolean(downloading) || !months.length} onChange={(event) => chooseMonth(event.target.value)}>
                {!months.length && <option value="">No recorded months</option>}
                {months.map((month) => <option key={month.key} value={month.key}>{month.label}</option>)}
              </select>
              <button type="button" className="bar-icon-button" aria-label="Next attendance month" disabled={loading || Boolean(downloading) || monthIndex < 0 || monthIndex >= months.length - 1} onClick={() => chooseMonth(months[monthIndex + 1].key)}><ChevronRight size={17} /></button>
            </div>
          </div>
          <div className="bar-register-info"><strong>{monthLabel}</strong><p id={titleId + "-description"}>{rows.length} students · {recordedDays} days recorded · {data?.calendar_type === "shamsi" ? "Shamsi" : "Gregorian"}</p></div>
          <div className="bar-toolbar-actions">
            <button type="button" className="bar-download-button" disabled={loading || Boolean(error) || Boolean(downloading) || !rows.length} onClick={() => download("pdf")} aria-label="Download attendance PDF"><Download size={15} /><span>{downloading === "pdf" ? "Preparing..." : <><span className="bar-download-prefix">Download </span>PDF</>}</span></button>
            <button type="button" className="bar-download-button" disabled={loading || Boolean(error) || Boolean(downloading) || !rows.length} onClick={() => download("csv")} aria-label="Download attendance CSV"><FileSpreadsheet size={15} />CSV</button>
            <button type="button" className="bar-icon-button" aria-label="Refresh attendance" disabled={loading || Boolean(downloading)} onClick={() => setRefresh((value) => value + 1)}><RefreshCcw size={17} /></button>
          </div>
        </div>
        <div className="bar-legend" aria-label="Attendance symbols">
          {Object.entries(REGISTER_STATUSES).map(([key, status]) => <span key={key}><i className={"bar-mark bar-mark-" + status.tone} aria-hidden="true">{status.mark || "–"}</i>{status.label}</span>)}
        </div>
        {exportError && <p className="bar-export-error" role="alert">{exportError}</p>}
        {loading ? <div className="bar-state" role="status"><RefreshCcw size={25} className="bar-spin" aria-hidden="true" /><strong>Loading monthly attendance…</strong></div>
          : error ? <div className="bar-state" role="alert"><AlertCircle size={26} aria-hidden="true" /><strong>Could not load attendance</strong><p>{error}</p><button type="button" className="bar-retry" onClick={() => setRefresh((value) => value + 1)}>Try again</button></div>
            : !months.length ? <div className="bar-state"><CalendarDays size={30} aria-hidden="true" /><strong>No attendance recorded for this batch</strong><p>Every month with saved attendance will appear here, including months after the planned end date.</p></div>
              : <div className="bar-sheet" role="region" aria-label={monthLabel + " attendance register"} tabIndex={0} aria-busy={loading}>
                <table>
                  <caption className="sr-only">{formatBatchLabel(data.batch)} — {monthLabel} attendance register</caption>
                  <thead><tr>
                    <th scope="col" className="bar-student-heading">Student</th>
                    {data.dates.map((date) => <th scope="col" key={date.date} className="bar-date-heading" aria-label={date.day + " " + monthLabel + ", " + date.weekday}><strong>{date.day}</strong><span>{date.weekday}</span></th>)}
                    <th scope="col" className="bar-total-heading">Present</th><th scope="col" className="bar-total-heading">Absent</th><th scope="col" className="bar-total-heading">Late</th>
                  </tr></thead>
                  <tbody>{rows.map((student, index) => <tr key={student.id}>
                    <th scope="row" className="bar-student-name"><span className="bar-row-number">{index + 1}</span><span><strong>{student.name}</strong><small>{student.guardian_name || student.student_number}</small></span></th>
                    {student.cells.map((cell) => <td key={cell.date} className="bar-attendance-cell" data-student={student.id} data-date={cell.date} data-status={cell.status} aria-label={student.name + ", " + cell.day + " " + monthLabel + ": " + cell.label} title={cell.label + (cell.record?.remarks ? " · " + cell.record.remarks : "")}><span className={"bar-mark bar-mark-" + cell.tone} aria-hidden="true">{cell.mark}</span></td>)}
                    <td className="bar-total">{student.counts.present}</td><td className="bar-total">{student.counts.absent}</td><td className="bar-total">{student.counts.late}</td>
                  </tr>)}</tbody>
                </table>
              </div>}
      </section>
    </div>,
    document.body,
  );
}
