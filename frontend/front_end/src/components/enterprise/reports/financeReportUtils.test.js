import assert from "node:assert/strict";
import test from "node:test";
import { FINANCE_PERMISSIONS, financeChange, financeChartData } from "./financeReportUtils.js";
import { filterByPermission } from "../../navigation/navUtils.js";
import { createPageIndex } from "../../navigation/search/pageSearchUtils.js";

test("income and spending changes communicate the correct direction", () => {
  assert.equal(financeChange(100, 80).positive, true);
  assert.equal(financeChange(100, 80, true).positive, false);
  assert.equal(financeChange(-10, -30).direction, "higher");
  assert.equal(financeChange(0, 0).direction, "unchanged");
  assert.equal(financeChange(100, null), null);
  assert.equal(financeChange(100, 0).amount, 100);
});

test("finance chart preserves negative net and refunded income", () => {
  const data = financeChartData([{ label: "Day 1", income: "-25.50", spending: "10.00", net: "-35.50" }]);
  assert.deepEqual(data.datasets.map((series) => series.data), [[-25.5], [10], [-35.5]]);
});

test("sidebar and page search require every finance permission", () => {
  const navigation = [{ label: "Finance", children: [{ label: "Finance Report", path: "/reports/finance", permission: "reports.view", requiredPermissions: FINANCE_PERMISSIONS }] }];
  for (const missing of FINANCE_PERMISSIONS) {
    const can = (permission) => FINANCE_PERMISSIONS.includes(permission) && permission !== missing;
    assert.equal(filterByPermission(navigation, can)[0].children.length, 0);
    assert.equal(createPageIndex(navigation, can).length, 0);
  }
  assert.equal(filterByPermission(navigation, () => true)[0].children.length, 1);
  assert.equal(createPageIndex(navigation, () => true).length, 1);
});
