import assert from "node:assert/strict";
import test from "node:test";
import {
  attendanceBatchOptions, attendanceDate, attendanceForBatch,
  attendanceRange, attendanceStatus, buildAttendanceMonths,
} from "./studentAttendanceCalendar.js";

const cells = (months) => months.flatMap((month) => month.cells).filter(Boolean);
const build = (start, end, records = [], calendar = "gregorian") => buildAttendanceMonths({ start, end, records, calendar });
const record = (date, status, class_fk = 1, extra = {}) => ({ date, status, class_fk, calendar_type: "gregorian", ...extra });

test("current batches are listed first and repeated previous enrollments do not replace them", () => {
  const options = attendanceBatchOptions({
    current_enrollments: [{ batch: 2, batch_name: "Current" }, { batch: null }],
    previous_enrollments: [{ batch: 1 }, { batch: 2, batch_name: "Old enrollment" }],
  });
  assert.deepEqual(options.map((option) => [option.id, option.isCurrent]), [["2", true], ["1", false]]);
  assert.equal(options[0].enrollment.batch_name, "Current");
  assert.equal(attendanceBatchOptions({ previous_enrollments: [{ batch: 1 }] })[0].isCurrent, false);
  assert.deepEqual(attendanceBatchOptions(null), []);
});

test("dates normalize independently of the display calendar and invalid dates are excluded", () => {
  assert.equal(attendanceDate("1405-01-01", "shamsi"), "2026-03-21");
  assert.equal(attendanceDate("2026-03-21", "gregorian"), "2026-03-21");
  assert.equal(attendanceDate("2026-03-21T00:00:00Z"), "2026-03-21");
  assert.equal(attendanceDate("2026-02-30"), "");
  assert.equal(attendanceDate("1404-12-30", "shamsi"), "");
  assert.equal(attendanceDate(undefined), "");
});

test("unmarked records cannot turn into absences and legacy presence flags still work", () => {
  assert.equal(attendanceStatus({ is_marked: false, status: "absent", is_present: false }), "unmarked");
  assert.equal(attendanceStatus({ is_present: true }), "present");
  assert.equal(attendanceStatus({ is_present: false }), "absent");
  assert.equal(attendanceStatus({}), "unmarked");
  assert.equal(attendanceStatus(null), "unmarked");
});

test("records belong only to the selected batch and exclude unmarked and invalid entries", () => {
  const rows = [
    record("2026-11-01", "present"),
    record("2026-11-02", "absent", 2),
    record("2026-11-03", "absent", 1, { is_marked: false }),
    record("2026-11-04", "late", { id: 1 }),
    record("2026-02-30", "present"),
  ];
  assert.deepEqual(attendanceForBatch(rows, "1").map((row) => row.dateIso), ["2026-11-01", "2026-11-04"]);
  assert.deepEqual(attendanceForBatch(rows, undefined), []);
});

test("the full batch schedule wins over sparse attendance and the student's enrollment date", () => {
  const [batch] = attendanceBatchOptions({ current_enrollments: [{
    batch: 1, enrollment_date: "2026-11-05", calendar_type: "gregorian",
    batch_details: { startDate: "2026-09-17", endDate: "2027-01-09", calendar_type: "gregorian" },
  }] });
  assert.deepEqual(attendanceRange(batch, attendanceForBatch([record("2026-11-10", "present")], 1), "2026-11-29"), { start: "2026-09-17", end: "2027-01-09" });
  assert.deepEqual(attendanceRange(batch, [], "2026-11-29"), { start: "2026-09-17", end: "2027-01-09" });
});

test("all months appear across a Gregorian year boundary even when no attendance is marked", () => {
  const months = build("2026-10-29", "2027-01-04");
  assert.deepEqual(months.map((month) => month.title), ["October 2026", "November 2026", "December 2026", "January 2027"]);
  assert.ok(cells(months).filter((day) => day.inRange).every((day) => day.status === "unmarked" && day.tone === "unmarked"));
  assert.equal(cells(months).find((day) => day.date === "2026-10-28").status, "outside");
  assert.equal(cells(months).find((day) => day.date === "2027-01-05").status, "outside");
});

test("Gregorian February respects leap years and weekday alignment", () => {
  assert.equal(cells(build("2024-02-01", "2024-02-29")).length, 29);
  assert.equal(cells(build("2025-02-01", "2025-02-28")).length, 28);
  const [november] = build("2026-11-01", "2026-11-30");
  assert.equal(november.cells[0].number, 1); // Sunday.
});

test("Shamsi months include the year transition and use Saturday as the first weekday", () => {
  const months = build("2026-03-19", "2026-04-23", [], "shamsi");
  assert.deepEqual(months.map((month) => month.title), ["Hut 1404", "Hamal 1405", "Sawr 1405"]);
  assert.equal(months[1].cells[0].number, 1); // Hamal 1 is Saturday, March 21.
  assert.equal(months[1].cells[0].date, "2026-03-21");
  assert.equal(cells([months[0]]).length, 29);
  assert.equal(cells([months[1]]).length, 31);
});

test("Shamsi leap-year final day exists and follows the correct date", () => {
  const months = build("2025-03-19", "2025-03-21", [], "shamsi");
  const leapDay = cells(months).find((day) => day.date === "2025-03-20");
  assert.equal(leapDay.number, 30);
  assert.equal(leapDay.inRange, true);
  assert.equal(months[1].title, "Hamal 1404");
});

test("colors represent attendance without treating leave or holidays as absence", () => {
  const records = attendanceForBatch([
    record("2026-11-01", "present"), record("2026-11-02", "absent"),
    record("2026-11-03", "late"), record("2026-11-04", "excused"),
    record("2026-11-05", "sick_leave"), record("2026-11-06", "holiday"),
    record("2026-11-07", "absent", 1, { is_marked: false }),
  ], 1);
  const days = cells(build("2026-11-01", "2026-11-30", records));
  assert.deepEqual(days.slice(0, 7).map((day) => day.tone), ["present", "absent", "present", "unmarked", "unmarked", "unmarked", "unmarked"]);
  assert.equal(days[6].status, "unmarked");
  assert.equal(days[29].status, "unmarked");
});

test("Shamsi API attendance lands on its Gregorian day before display in either calendar", () => {
  const records = attendanceForBatch([{ class_fk: 1, date: "1405-01-01", calendar_type: "shamsi", status: "present" }], 1);
  assert.equal(cells(build("2026-03-21", "2026-03-22", records)).find((day) => day.date === "2026-03-21").status, "present");
  assert.equal(cells(build("2026-03-21", "2026-03-22", records, "shamsi")).find((day) => day.number === 1).status, "present");
});

test("empty and incomplete schedules have safe fallbacks", () => {
  assert.deepEqual(build("", ""), []);
  assert.deepEqual(build("2026-12-01", "2026-11-01"), []);
  assert.deepEqual(attendanceRange(null, [], "2026-11-29"), { start: "", end: "" });
  assert.deepEqual(attendanceRange({ enrolledOn: "2026-11-01" }, [], "2026-11-29"), { start: "2026-11-01", end: "2026-11-29" });
  assert.deepEqual(attendanceRange({ startDate: "2027-01-01" }, [], "2026-11-29"), { start: "2027-01-01", end: "2027-01-01" });
});

test("attendance after the planned end stays visible within the same month", () => {
  const records = attendanceForBatch([
    record("2026-11-12", "present"),
    record("2026-11-14", "absent"),
  ], 1);
  const range = attendanceRange({ startDate: "2026-11-01", endDate: "2026-11-10" }, records, "2026-11-29");
  assert.deepEqual(range, { start: "2026-11-01", end: "2026-11-14" });
  const days = cells(buildAttendanceMonths({ ...range, records }));
  assert.equal(days.find((day) => day.date === "2026-11-12").tone, "present");
  assert.equal(days.find((day) => day.date === "2026-11-14").tone, "absent");
  assert.equal(days.find((day) => day.date === "2026-11-13").status, "unmarked");
});

test("late attendance extends calendars through all extra months and the next year", () => {
  const records = attendanceForBatch([
    record("2027-02-09", "present"),
    record("2027-01-05", "absent"),
  ], 1);
  const range = attendanceRange({ startDate: "2026-11-01", endDate: "2026-12-20" }, records, "2026-11-29");
  const months = buildAttendanceMonths({ ...range, records });
  assert.equal(range.end, "2027-02-09");
  assert.deepEqual(months.map((month) => month.title), ["November 2026", "December 2026", "January 2027", "February 2027"]);
  const days = cells(months);
  assert.equal(days.find((day) => day.date === "2027-01-05").tone, "absent");
  assert.equal(days.find((day) => day.date === "2027-02-09").tone, "present");
  assert.equal(days.find((day) => day.date === "2027-01-20").status, "unmarked");
});

test("attendance after the planned end extends across the Shamsi year boundary", () => {
  const records = attendanceForBatch([{ class_fk: 1, date: "1405-02-04", calendar_type: "shamsi", status: "present" }], 1);
  const range = attendanceRange({
    startDate: attendanceDate("1404-12-01", "shamsi"),
    endDate: attendanceDate("1404-12-29", "shamsi"),
  }, records, "2026-03-20");
  const months = buildAttendanceMonths({ ...range, records, calendar: "shamsi" });
  assert.equal(range.end, records[0].dateIso);
  assert.deepEqual(months.map((month) => month.title), ["Hut 1404", "Hamal 1405", "Sawr 1405"]);
  const latestDay = cells(months).find((day) => day.date === records[0].dateIso);
  assert.equal(latestDay.number, 4);
  assert.equal(latestDay.tone, "present");
});

test("unmarked records and other batches cannot extend the selected batch's calendar", () => {
  const records = attendanceForBatch([
    record("2027-01-05", "present", 2),
    record("2028-01-05", "absent", 1, { is_marked: false }),
  ], 1);
  assert.deepEqual(attendanceRange({ startDate: "2026-11-01", endDate: "2026-11-30" }, records, "2026-12-20"), { start: "2026-11-01", end: "2026-11-30" });
});
