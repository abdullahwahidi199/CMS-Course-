export const MAIN_STATUSES = [
  { value: "present", label: "Present", short: "P" },
  { value: "absent", label: "Absent", short: "A" },
  { value: "late", label: "Late", short: "L" },
];
export const OTHER_STATUSES = [
  { value: "holiday", label: "Holiday" },
];
export const statusLabel = (value) => [...MAIN_STATUSES, ...OTHER_STATUSES].find((s) => s.value === value)?.label || "Unmarked";
export const sessionLabel = (value) => ({ open: "In progress", draft: "Draft", submitted: "Saved", approved: "Approved", locked: "Locked" })[value] || value;
export function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
const allowedStatuses = new Set([...MAIN_STATUSES, ...OTHER_STATUSES].map((status) => status.value));
export const draftRecords = (rows = []) => rows.map((row) => ({ ...row, status: row.is_marked === false || !allowedStatuses.has(row.status) ? "" : row.status }));
export function changedRecords(rows, baseline) {
  const previous = new Map(baseline.map((row) => [row.id, row.status]));
  return rows.filter((row) => row.status && row.status !== previous.get(row.id)).map(({ id, status }) => ({ id, status }));
}
export function countRecords(rows) {
  return rows.reduce((counts, row) => {
    counts[row.status || "unmarked"] = (counts[row.status || "unmarked"] || 0) + 1;
    return counts;
  }, { present: 0, absent: 0, late: 0, unmarked: 0 });
}
export function visibleRecords(rows, search, filter) {
  const term = search.trim().toLocaleLowerCase();
  return rows.filter((row) => (!term || `${row.student_name} ${row.guardian_name} ${row.student_number}`.toLocaleLowerCase().includes(term)) &&
    (filter === "all" || (filter === "unmarked" ? !row.status : row.status === filter)));
}
export function downloadRegister(session, records) {
  const cell = (value) => `"${String(value ?? "").replace(/^[=+@-]/, "'$&").replaceAll('"', '""')}"`;
  const rows = [["Student", "Father name", "Status", "Date", "Class"], ...records.map((row) => [row.student_name, row.guardian_name, statusLabel(row.status), session.date, session.batch_name])];
  const url = URL.createObjectURL(new Blob(["\uFEFF" + rows.map((row) => row.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `attendance-${session.id}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
