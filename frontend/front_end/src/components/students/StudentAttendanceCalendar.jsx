import { useId, useState } from "react";
import { CalendarCheck2, GraduationCap } from "lucide-react";
import { useCalendar } from "../../hooks/useCalendar";
import { formatDate } from "../../utils/calendar";
import { formatBatchLabel } from "../../utils/batchLabel";
import { localDate } from "../attendance/attendanceUtils";
import { attendanceBatchOptions, attendanceForBatch, attendanceRange, buildAttendanceMonths } from "./studentAttendanceCalendar.js";

const statusLabels = { present: "Present", late: "Present, arrived late", absent: "Absent", unmarked: "Not marked", holiday: "Holiday", outside: "Outside batch dates" };
const notes = { late: "L", holiday: "H" };
const weekdays = { gregorian: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"], shamsi: ["Saturday", "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday"] };

export default function StudentAttendanceCalendar({ student }) {
  const { calendar } = useCalendar("batches");
  const selectId = useId();
  const [selectedBatchId, setSelectedBatchId] = useState("");
  const options = attendanceBatchOptions(student);
  const batch = options.find((option) => option.id === selectedBatchId) || options[0];
  const records = attendanceForBatch(student?.attendances, batch?.id);
  const today = localDate();
  const range = attendanceRange(batch, records, today);
  const months = buildAttendanceMonths({ ...range, calendar, records });
  const days = months.flatMap((month) => month.cells).filter((day) => day?.inRange);
  const present = days.filter((day) => day.tone === "present").length;
  const absent = days.filter((day) => day.status === "absent").length;
  const unmarked = days.filter((day) => day.status === "unmarked").length;
  const late = days.filter((day) => day.status === "late").length;
  const displayDate = (value) => formatDate(value, { calendar });

  return <div className="sd-stack sd-attendance-calendar">
    <div className="sd-section-intro"><h3>Attendance</h3><p>Day-by-day attendance across the full batch.</p></div>
    {!batch ? <section className="sd-card sd-empty"><GraduationCap size={26} aria-hidden="true" /><strong>No batch assigned</strong><p>Attendance calendars will appear when this student is enrolled in a batch.</p></section> : <>
      <section className="sd-card">
        <div className="sd-calendar-toolbar">
          <div className="sd-calendar-batch">
            <span className="sd-calendar-eyebrow"><CalendarCheck2 size={14} aria-hidden="true" />{batch.isCurrent ? "Current batch" : "Previous batch"}</span>
            <h4>{formatBatchLabel(batch.enrollment)}</h4>
            {range.start && <p>{displayDate(range.start)} <span aria-hidden="true">–</span> {displayDate(range.end)}<span className="sd-calendar-duration">{months.length} {months.length === 1 ? "month" : "months"} · {calendar === "shamsi" ? "Shamsi" : "Gregorian"}</span></p>}
          </div>
          {options.length > 1 && <div className="sd-calendar-select"><label htmlFor={selectId}>Batch</label>
            <select id={selectId} value={batch.id} onChange={(event) => setSelectedBatchId(event.target.value)}>
              {options.map((option) => <option key={option.id} value={option.id}>{formatBatchLabel(option.enrollment)} ({option.isCurrent ? "Current" : "Previous"})</option>)}
            </select>
          </div>}
        </div>
        <div className="sd-calendar-legend" aria-label="Attendance color key">
          {[["present", "Present", present], ["absent", "Absent", absent], ["unmarked", "Not marked", unmarked]].map(([tone, title, count]) =>
            <span key={tone}><i className={"sd-calendar-swatch sd-day-" + tone} aria-hidden="true" />{title}<strong>{count}</strong></span>,
          )}
          {late > 0 && <small>{late} late {late === 1 ? "arrival" : "arrivals"} included in present</small>}
        </div>
      </section>
      {months.length ? <div className="sd-calendar-grid">
        {months.map((month) => <section key={month.key} className="sd-card sd-calendar-month">
          <table>
            <caption>{month.title}</caption>
            <thead><tr>{weekdays[calendar].map((day) => <th key={day} scope="col"><abbr title={day}>{day.slice(0, 3)}</abbr></th>)}</tr></thead>
            <tbody>{Array.from({ length: 6 }, (_, week) => <tr key={week}>
              {month.cells.slice(week * 7, week * 7 + 7).map((day, index) => <td key={day?.date || "empty-" + index}>
                {day && <span
                  className={"sd-calendar-day sd-day-" + day.tone + (day.inRange ? "" : " sd-day-outside") + (day.date === today ? " sd-day-today" : "")}
                  title={displayDate(day.date) + " · " + (statusLabels[day.status] || day.status) + (day.record?.remarks ? " · " + day.record.remarks : "")}
                  aria-label={displayDate(day.date) + ": " + (statusLabels[day.status] || day.status)}
                  aria-current={day.date === today ? "date" : undefined}
                  data-date={day.date} data-status={day.status}
                >{day.number}{notes[day.status] && <sup aria-hidden="true">{notes[day.status]}</sup>}</span>}
              </td>)}
            </tr>)}</tbody>
          </table>
        </section>)}
      </div> : <section className="sd-card sd-empty"><CalendarCheck2 size={26} aria-hidden="true" /><strong>Batch dates are not available</strong><p>Add start and end dates to this batch to display its full attendance calendar.</p></section>}
      {days.some((day) => notes[day.status]) && <p className="sd-calendar-note">L = late · H = holiday. Blank days are not marked.</p>}
    </>}
  </div>;
}
