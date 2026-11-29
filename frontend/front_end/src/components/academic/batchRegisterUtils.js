export const REGISTER_STATUSES = {
  present: { mark: "P", label: "Present", tone: "present" },
  absent: { mark: "A", label: "Absent", tone: "absent" },
  late: { mark: "L", label: "Late", tone: "late" },
  holiday: { mark: "H", label: "Holiday", tone: "holiday" },
  unmarked: { mark: "", label: "Not marked", tone: "unmarked" },
};

export function buildRegisterRows(students = [], dates = [], records = []) {
  const byStudent = new Map();
  for (const record of records) {
    if (record.is_marked === false || !REGISTER_STATUSES[record.status] || record.status === "unmarked") continue;
    const id = String(record.student);
    if (!byStudent.has(id)) byStudent.set(id, new Map());
    byStudent.get(id).set(record.date, record);
  }
  return students.map((student) => {
    const counts = { present: 0, absent: 0, late: 0 };
    const cells = dates.map((date) => {
      const record = byStudent.get(String(student.id))?.get(date.date);
      const status = record?.status || "unmarked";
      if (Object.hasOwn(counts, status)) counts[status] += 1;
      return { ...date, status, record, ...REGISTER_STATUSES[status] };
    });
    return { ...student, cells, counts };
  });
}
