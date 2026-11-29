import { formatBatchLabel } from "../../utils/batchLabel.js";

export function normalizeRows(payload) {
  return Array.isArray(payload) ? payload : Array.isArray(payload?.results) ? payload.results : [];
}

export function roomBatches(room) {
  return normalizeRows(room?.classes);
}

export function roomForBatch(batch) {
  const details = batch?.roomOfClass_details || (typeof batch?.roomOfClass === "object" ? batch.roomOfClass : null);
  const id = details?.id ?? (typeof batch?.roomOfClass !== "object" ? batch?.roomOfClass : null);
  const name = details?.name || batch?.room_name || "";
  return { key: id !== null && id !== undefined ? String(id) : name ? `name:${name}` : "unassigned", name: name || "Unassigned" };
}

export function teachersForBatch(batch) {
  const details = normalizeRows(batch?.teachers_details);
  const source = details.length ? details : normalizeRows(batch?.teachers);
  const teachers = source.filter((teacher) => teacher !== null && teacher !== undefined).map((teacher) => {
    if (teacher && typeof teacher === "object") return { key: String(teacher.id ?? teacher.full_name ?? teacher.name), name: teacher.full_name || teacher.name || "Teacher name unavailable" };
    return { key: String(teacher), name: "Teacher name unavailable" };
  });
  return [...new Map(teachers.map((teacher) => [teacher.key, teacher])).values()];
}

export function timeMinutes(value) {
  const match = String(value || "").match(/^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3] || 0);
  if (hours > 23 || minutes > 59 || seconds > 59) return null;
  return hours * 60 + minutes;
}

export function formatClassTime(value) {
  const minutes = timeMinutes(value);
  return minutes === null ? "Not set" : `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function timeRange(batch) {
  if (timeMinutes(batch?.start_time) === null && timeMinutes(batch?.end_time) === null) return "Time not set";
  return `${formatClassTime(batch.start_time)} \u2013 ${formatClassTime(batch.end_time)}`;
}

export function durationLabel(batch) {
  const start = timeMinutes(batch?.start_time);
  const end = timeMinutes(batch?.end_time);
  if (start === null || end === null) return "";
  const total = end >= start ? end - start : end + 1440 - start;
  if (total < 60) return `${total} min`;
  return `${Math.floor(total / 60)}h${total % 60 ? ` ${total % 60}m` : ""}`;
}

export function isActiveBatch(batch) {
  return batch?.is_active !== false && batch?.is_archived !== true;
}

export function compareBatchTimes(a, b) {
  const aTime = timeMinutes(a.start_time) ?? Infinity;
  const bTime = timeMinutes(b.start_time) ?? Infinity;
  return (aTime === bTime ? 0 : aTime - bTime) || formatBatchLabel(a).localeCompare(formatBatchLabel(b), undefined, { numeric: true });
}

export function normalizedText(value) {
  return String(value || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function matchesQuery(value, query) {
  const text = normalizedText(value);
  return normalizedText(query).split(/\s+/).filter(Boolean).every((term) => text.includes(term));
}

export function batchSearchText(batch) {
  return [formatBatchLabel(batch), batch.subjects, roomForBatch(batch).name, teachersForBatch(batch).map((teacher) => teacher.name).join(" "), batch.start_time, batch.end_time].filter(Boolean).join(" ");
}

export function roomTimetablePath(room) {
  const query = new URLSearchParams({ room: String(room.id), room_name: room.name });
  return `/admin/dashboard/school/timetable?${query}`;
}
