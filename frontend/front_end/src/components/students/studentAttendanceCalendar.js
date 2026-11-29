import {
  CALENDAR_TYPES, ENGLISH_SHAMSI_MONTHS, normalizeDateInput,
  shamsiMonthLength, toGregorian, toShamsi,
} from "../../utils/calendar.js";

const iso = (year, month, day) => [String(year).padStart(4, "0"), String(month).padStart(2, "0"), String(day).padStart(2, "0")].join("-");
const gregorianMonths = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const batchId = (value) => value && typeof value === "object" ? value.id : value;

export function attendanceDate(value, sourceCalendar) {
  const text = normalizeDateInput(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return "";
  const year = Number(text.slice(0, 4));
  const isShamsi = year < 1700 && sourceCalendar !== CALENDAR_TYPES.gregorian;
  const result = isShamsi ? toGregorian(text) : text;
  if (!result) return "";
  const [y, m, d] = result.split("-").map(Number);
  const date = new Date(result + "T12:00:00Z");
  return date.getUTCFullYear() === y && date.getUTCMonth() + 1 === m && date.getUTCDate() === d ? result : "";
}

export function attendanceStatus(row) {
  if (!row || row.is_marked === false) return "unmarked";
  const status = row.status || (row.is_present === true ? "present" : row.is_present === false ? "absent" : "unmarked");
  return ["present", "absent", "late", "holiday"].includes(status) ? status : "unmarked";
}

export function attendanceBatchOptions(student) {
  const options = new Map();
  const add = (enrollment, isCurrent) => {
    const id = batchId(enrollment.batch) ?? enrollment.batch_details?.id;
    if (id === null || id === undefined || options.has(String(id))) return;
    const batch = enrollment.batch_details || (typeof enrollment.batch === "object" ? enrollment.batch : {}) || {};
    options.set(String(id), {
      id: String(id), enrollment, isCurrent,
      startDate: attendanceDate(batch.startDate, batch.calendar_type),
      endDate: attendanceDate(batch.endDate, batch.calendar_type),
      enrolledOn: attendanceDate(enrollment.enrollment_date, enrollment.calendar_type),
    });
  };
  (student?.current_enrollments || []).forEach((enrollment) => add(enrollment, true));
  (student?.previous_enrollments || []).forEach((enrollment) => add(enrollment, false));
  return [...options.values()];
}

export function attendanceForBatch(rows = [], id) {
  if (id === undefined || id === null) return [];
  return rows.filter((row) => row.is_marked !== false && String(batchId(row.class_fk) ?? batchId(row.batch)) === String(id))
    .map((row) => ({ ...row, dateIso: attendanceDate(row.date, row.calendar_type), status: attendanceStatus(row) }))
    .filter((row) => row.dateIso && row.status !== "unmarked");
}

export function attendanceRange(batch, records = [], today) {
  const dates = records.map((row) => row.dateIso).filter(Boolean).sort();
  const start = batch?.startDate || batch?.enrolledOn || dates[0] || "";
  if (!start) return { start: "", end: "" };
  const end = [start, batch?.endDate || today, dates.at(-1)].filter(Boolean).sort().at(-1);
  return { start, end: end >= start ? end : start };
}

export function buildAttendanceMonths({ start, end, calendar = CALENDAR_TYPES.gregorian, records = [] }) {
  if (!start || !end || end < start) return [];
  const shamsi = calendar === CALENDAR_TYPES.shamsi;
  const parts = (value) => {
    if (shamsi) return toShamsi(value);
    const [year, month, day] = value.split("-").map(Number);
    return { year, month, day };
  };
  const first = parts(start);
  const last = parts(end);
  const byDate = new Map(records.map((row) => [row.dateIso, row]));
  const months = [];
  for (let index = first.year * 12 + first.month - 1; index <= last.year * 12 + last.month - 1; index += 1) {
    const year = Math.floor(index / 12);
    const month = index % 12 + 1;
    const dayIso = (day) => shamsi ? toGregorian(year, month, day) : iso(year, month, day);
    const weekday = new Date(dayIso(1) + "T12:00:00Z").getUTCDay();
    const offset = shamsi ? (weekday + 1) % 7 : weekday;
    const length = shamsi ? shamsiMonthLength(year, month) : new Date(Date.UTC(year, month, 0)).getUTCDate();
    const cells = Array.from({ length: 42 }, (_, position) => {
      const number = position - offset + 1;
      if (number < 1 || number > length) return null;
      const date = dayIso(number);
      const inRange = date >= start && date <= end;
      const record = inRange ? byDate.get(date) : null;
      const status = inRange ? attendanceStatus(record) : "outside";
      const tone = ["present", "late"].includes(status) ? "present" : status === "absent" ? "absent" : "unmarked";
      return { number, date, inRange, status, tone, record };
    });
    months.push({ key: iso(year, month, 1), title: (shamsi ? ENGLISH_SHAMSI_MONTHS : gregorianMonths)[month - 1] + " " + year, cells });
  }
  return months;
}
