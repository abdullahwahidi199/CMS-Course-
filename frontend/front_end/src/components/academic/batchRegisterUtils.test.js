import assert from "node:assert/strict";
import test from "node:test";
import { buildRegisterRows } from "./batchRegisterUtils.js";

const students = [{ id: 1, name: "Amin" }, { id: 2, name: "Bashir" }];
const dates = [{ date: "2026-11-01", day: 1 }, { date: "2026-11-02", day: 2 }, { date: "2026-11-03", day: 3 }];

test("the sheet includes every student and date, leaving missing attendance blank", () => {
  const rows = buildRegisterRows(students, dates, [{ student: 1, date: "2026-11-01", status: "present" }]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((row) => row.cells.length), [3, 3]);
  assert.equal(rows[0].cells[0].mark, "P");
  assert.equal(rows[0].cells[1].mark, "");
  assert.ok(rows[1].cells.every((cell) => cell.status === "unmarked"));
});
test("attendance is matched to both student and date with numeric or string IDs", () => {
  const rows = buildRegisterRows(students, dates, [{ student: "2", date: "2026-11-02", status: "absent" }]);
  assert.equal(rows[0].cells[1].status, "unmarked");
  assert.equal(rows[1].cells[1].mark, "A");
  assert.equal(rows[1].cells[0].status, "unmarked");
});
test("present, absent, late and holiday keep the supported register symbols", () => {
  const records = ["present", "absent", "late"].map((status, index) => ({ student: 1, date: dates[index].date, status }));
  const [row] = buildRegisterRows(students, dates, records);
  assert.deepEqual(row.cells.map((cell) => cell.mark), ["P", "A", "L"]);
  assert.deepEqual(row.counts, { present: 1, absent: 1, late: 1 });
  const [leave] = buildRegisterRows(students, dates, ["excused", "sick_leave", "holiday"].map((status, index) => ({ student: 1, date: dates[index].date, status })));
  assert.deepEqual(leave.cells.map((cell) => cell.mark), ["", "", "H"]);
  assert.deepEqual(leave.counts, { present: 0, absent: 0, late: 0 });
});
test("unmarked and unknown statuses never become absences", () => {
  const [row] = buildRegisterRows(students, dates, [
    { student: 1, date: "2026-11-01", status: "absent", is_marked: false },
    { student: 1, date: "2026-11-02", status: "invalid" },
  ]);
  assert.ok(row.cells.every((cell) => cell.status === "unmarked" && cell.mark === ""));
  assert.equal(row.counts.absent, 0);
});
test("records from another month or student cannot change row totals", () => {
  const [row] = buildRegisterRows(students, dates, [
    { student: 1, date: "2027-01-01", status: "absent" },
    { student: 99, date: "2026-11-01", status: "present" },
  ]);
  assert.deepEqual(row.counts, { present: 0, absent: 0, late: 0 });
});
test("building a register preserves the source data", () => {
  const sourceStudents = structuredClone(students);
  const sourceDates = structuredClone(dates);
  buildRegisterRows(students, dates, []);
  assert.deepEqual(students, sourceStudents);
  assert.deepEqual(dates, sourceDates);
  assert.deepEqual(buildRegisterRows(), []);
});
