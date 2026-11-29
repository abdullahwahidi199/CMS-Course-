import assert from "node:assert/strict";
import test from "node:test";
import { createPageIndex, normalizeSearchText, safeRecentPaths, searchPages } from "./pageSearchUtils.js";

const pages = [
  { label: "Attendance", path: "/attendance", group: "Academic", description: "Mark class registers and review roll calls.", keywords: ["register", "attendence", "present", "absent"], priority: 90 },
  { label: "Attendance Report", path: "/reports/attendance", group: "Reports", description: "Export attendance summaries.", keywords: ["statistics", "export"] },
  { label: "Billing", path: "/billing", group: "Finance", description: "Student fees, invoices and payments.", keywords: ["fees", "tuition", "invoices"], priority: 80 },
  { label: "Fees Report", path: "/reports/fees", group: "Reports", description: "Review fee summaries.", keywords: ["reports", "export"] },
  { label: "Batches", path: "/classes", group: "Academic", description: "Classes and assigned teachers.", keywords: ["classes", "class", "batch"] },
  { label: "Point of sale", path: "/pos", group: "Stationery", description: "Sell products and complete checkout.", keywords: ["pos", "cash register", "cashier"] },
  { label: "Settings", path: "/settings", group: "Account", description: "Account and appearance preferences.", keywords: ["theme", "dark mode"] },
];
const paths = (query, section) => searchPages(pages, query, section).map((page) => page.path);

test("exact titles and exact aliases rank above partial title matches", () => {
  assert.equal(paths("attendance")[0], "/attendance");
  assert.equal(paths("fees")[0], "/billing");
  assert.equal(paths("Billing")[0], "/billing");
});
test("related terms find the intended destination", () => {
  for (const [query, path] of [["tuition", "/billing"], ["classes", "/classes"], ["POS", "/pos"], ["cash register", "/pos"], ["dark mode", "/settings"], ["roll call", "/attendance"]]) {
    assert.equal(paths(query)[0], path, query);
  }
});
test("common misspellings and transposed letters still match", () => {
  assert.equal(paths("attendnace")[0], "/attendance");
  assert.equal(paths("bililng")[0], "/billing");
  assert.equal(paths("attendence")[0], "/attendance");
});
test("multiword queries work in any order and ignore navigation words", () => {
  assert.equal(paths("report attendance")[0], "/reports/attendance");
  assert.equal(paths("open the billing page")[0], "/billing");
  assert.equal(paths("find my cash register")[0], "/pos");
});
test("normalization handles punctuation, accents and non-Latin text", () => {
  assert.equal(normalizeSearchText("  CAFÉ / fees-PAYMENTS!! "), "cafe fees payments");
  const localized = [{ label: "حاضری", path: "/attendance", group: "Academic", keywords: [] }];
  assert.equal(searchPages(localized, "حاضری")[0].path, "/attendance");
});
test("all meaningful words must match and irrelevant queries return nothing", () => {
  assert.deepEqual(paths("attendance checkout"), []);
  assert.deepEqual(paths("zzqxxyy"), []);
});
test("section filters apply to results and empty queries", () => {
  assert.deepEqual(paths("attendance", "Reports"), ["/reports/attendance"]);
  assert.ok(searchPages(pages, "", "Academic").every((page) => page.group === "Academic"));
  assert.deepEqual(paths("POS", "Finance"), []);
  assert.deepEqual(paths("fees", "Unknown"), []);
});
test("empty searches use priority without changing the index or truncating matches", () => {
  assert.equal(searchPages(pages, "")[0].path, "/attendance");
  const many = Array.from({ length: 20 }, (_, index) => ({ label: "Report " + index, path: "/reports/" + index, group: "Reports", keywords: [] }));
  assert.equal(searchPages(many, "report").length, 20);
  const before = JSON.stringify(pages);
  searchPages(pages, "fees");
  assert.equal(JSON.stringify(pages), before);
});
test("the index honors page permissions and required parent permissions", () => {
  const navigation = [
    { label: "People", children: [
      { label: "Students", path: "/students", permission: "students.view" },
      { label: "Users", path: "/users", permission: "users.view" },
    ] },
    { label: "Restricted", path: "/restricted", permission: "restricted.view", requireParentPermission: true, children: [{ label: "Hidden child", path: "/hidden" }] },
    { label: "Container", path: "/container", permission: "container.view", children: [{ label: "Allowed child", path: "/allowed", permission: "students.view" }] },
    { label: "Help", path: "/help" },
  ];
  const index = createPageIndex(navigation, (permission) => permission === "students.view");
  assert.deepEqual(index.map((page) => page.path), ["/students", "/allowed", "/help"]);
  assert.equal(index[0].group, "People");
  assert.equal(createPageIndex(navigation).some((page) => page.path === "/students"), false);
});
test("the index deduplicates destinations and rejects external or dynamic links", () => {
  const index = createPageIndex([
    { label: "First", path: "/students/" }, { label: "Duplicate", path: "/students" },
    { label: "Dynamic", path: "/students/:id" }, { label: "External", path: "https://example.com" },
    { label: "External protocol relative", path: "//example.com" }, { label: "Relative", path: "students" },
  ]);
  assert.deepEqual(index.map((page) => page.path), ["/students"]);
  assert.equal(index[0].label, "First");
});
test("recent paths tolerate malformed storage, deduplicate and stay bounded", () => {
  assert.deepEqual(safeRecentPaths(null), []);
  assert.deepEqual(safeRecentPaths({ path: "/students" }), []);
  assert.deepEqual(safeRecentPaths(["/students", "/students", null, 3, "https://example.com", "//example.com", "/billing"]), ["/students", "/billing"]);
  assert.equal(safeRecentPaths(Array.from({ length: 12 }, (_, index) => "/page/" + index)).length, 6);
});
