import assert from "node:assert/strict";
import test from "node:test";
import { registerCsv } from "./batchRegisterExport.js";
import { REGISTER_STATUSES, buildRegisterRows } from "./batchRegisterUtils.js";
import { MAIN_STATUSES, OTHER_STATUSES, draftRecords } from "../attendance/attendanceUtils.js";

const dates = [{ date: "2026-05-22", day: 1 }, { date: "2026-05-23", day: 2 }];
const data = {
  batch: { id: 6, name: "Batch" }, month: { key: "1405-03", label: "Jawza 1405" },
  calendar_type: "shamsi", dates,
  students: [{ id: 1, name: "احمد", student_number: "ST-1" }, { id: 2, name: 'Amin, "A"', student_number: "ST-2" }],
  records: [{ student: 1, date: dates[0].date, status: "present" }, { student: 2, date: dates[1].date, status: "absent" }],
};

test("register and marking options contain exactly the requested statuses", () => {
  assert.deepEqual(Object.keys(REGISTER_STATUSES), ["present", "absent", "late", "holiday", "unmarked"]);
  assert.deepEqual([...MAIN_STATUSES, ...OTHER_STATUSES].map((status) => status.value), ["present", "absent", "late", "holiday"]);
});
test("legacy excused and sick leave display as not marked without changing saved data", () => {
  const records = [{ student: 1, date: dates[0].date, status: "excused" }, { student: 1, date: dates[1].date, status: "sick_leave" }];
  const rows = buildRegisterRows(data.students, dates, records);
  assert.ok(rows[0].cells.every((cell) => cell.status === "unmarked"));
  assert.deepEqual(draftRecords(records).map((row) => row.status), ["", ""]);
  assert.equal(records[0].status, "excused");
  assert.equal(records[1].status, "sick_leave");
});
test("CSV preserves Unicode names, month calendar, all dates and attendance marks", () => {
  const csv = registerCsv(data);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes('"1405-03-01","1405-03-02"'));
  assert.ok(csv.includes('"احمد"'));
  assert.ok(csv.includes('"ST-1","P","","1","0","0"'));
  assert.ok(csv.includes('"ST-2","","A","0","1","0"'));
  assert.equal(csv.split("\r\n").length, 3);
});
test("CSV correctly quotes commas and quotation marks", () => {
  assert.ok(registerCsv(data).includes('"Amin, ""A"""'));
});
test("CSV prevents spreadsheet formulas from being interpreted as names", () => {
  const csv = registerCsv({ ...data, students: [{ id: 3, name: '=HYPERLINK("bad")', student_number: "ST-3" }] });
  assert.ok(csv.includes('"\u0027=HYPERLINK(""bad"")"'));
});
test("downloads include every student beyond the normal list page size", () => {
  const students = Array.from({ length: 70 }, (_, index) => ({ id: index + 1, name: "Student " + index, student_number: "ST-" + index }));
  const csv = registerCsv({ ...data, students });
  assert.equal(csv.split("\r\n").length, 71);
  assert.ok(csv.includes('"Student 69"'));
});
