import assert from "node:assert/strict";
import test from "node:test";
import { CALENDAR_MODULES, defaultCalendarSettings, getModuleCalendar, normalizeCalendarSettings } from "./calendar.js";

test("settings expose Batches in place of Classes", () => {
  assert.ok(CALENDAR_MODULES.includes("batches"));
  assert.ok(!CALENDAR_MODULES.includes("classes"));
  assert.equal(defaultCalendarSettings.batches_calendar, "inherit");
});
test("old Classes selections remain the Batches selection", () => {
  const settings = normalizeCalendarSettings({ default_calendar: "shamsi", classes_calendar: "gregorian" });
  assert.equal(settings.batches_calendar, "gregorian");
  assert.equal(getModuleCalendar(settings, "batches"), "gregorian");
  assert.equal(getModuleCalendar(settings, "classes"), "gregorian");
});
test("explicit Batches choices override the old Classes key", () => {
  const settings = normalizeCalendarSettings({ default_calendar: "gregorian", batches_calendar: "shamsi", classes_calendar: "gregorian" });
  assert.equal(settings.classes_calendar, "shamsi");
  assert.equal(getModuleCalendar(settings, "batches"), "shamsi");
});
test("inherit does not resurrect an old Classes override", () => {
  const settings = normalizeCalendarSettings({ default_calendar: "shamsi", batches_calendar: "inherit", classes_calendar: "gregorian" });
  assert.equal(getModuleCalendar(settings, "batches"), "shamsi");
  assert.equal(getModuleCalendar(settings, "classes"), "shamsi");
});
test("Batches and Attendance can use different calendars", () => {
  const settings = { default_calendar: "shamsi", batches_calendar: "gregorian", attendance_calendar: "shamsi" };
  assert.equal(getModuleCalendar(settings, "batches"), "gregorian");
  assert.equal(getModuleCalendar(settings, "attendance"), "shamsi");
});
test("invalid Batches choices inherit the global default", () => {
  const settings = normalizeCalendarSettings({ default_calendar: "gregorian", batches_calendar: "invalid" });
  assert.equal(settings.batches_calendar, "inherit");
  assert.equal(getModuleCalendar(settings, "batches"), "gregorian");
});
test("save and reload preserve the Batches choice", () => {
  const old = normalizeCalendarSettings({ classes_calendar: "shamsi" });
  const saved = normalizeCalendarSettings({ ...old, batches_calendar: "gregorian" });
  const reopened = normalizeCalendarSettings(JSON.parse(JSON.stringify(saved)));
  assert.equal(reopened.batches_calendar, "gregorian");
  assert.equal(reopened.classes_calendar, "gregorian");
});
