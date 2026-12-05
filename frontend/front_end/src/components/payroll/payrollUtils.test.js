import test from "node:test";
import assert from "node:assert/strict";
import { money, positive, applicableAgreement, classShareOptions, cleanPayload, payrollActions, additionalPaymentAction, requestKey } from "./payrollUtils.js";
import { buildForm } from "./payrollForms.js";

const permissions = (...codes) => (code) => codes.includes(code);
const profile = { id: 1, employee_name: "Ahmad", category: "teacher", teacher: 10, agreements: [
  { id: 2, salary_type: "percentage", fixed_amount: "0.00", currency: "AFN", effective_from: "2026-02-01", effective_to: null },
  { id: 1, salary_type: "fixed", fixed_amount: "10000.00", currency: "AFN", effective_from: "2026-01-01", effective_to: "2026-01-31" },
], assigned_classes: [{ id: 3, name: "English A", is_active: true, is_archived: false }] };
const context = { profile, profiles: [profile], options: { classes: [{ id: 3, name: "English A" }, { id: 4, name: "Computer A" }], payment_methods: [{ value: "cash", label: "Cash" }] }, can: permissions("payroll.manage_advances"), perform: async () => {} };

test("money formatting preserves exact monetary strings", () => {
  assert.equal(money("9999999999.99"), "9,999,999,999.99 AFN");
  assert.equal(money("-200.50"), "-200.50 AFN");
  assert.equal(money("500", "USD"), "500.00 USD");
  assert.equal(money("0.01", ""), "0.01");
});

test("invalid or nonfinite currency values are never displayed as salary", () => {
  assert.equal(money("NaN"), "—");
  assert.equal(money("100.123"), "—");
  assert.equal(money(Infinity), "—");
});

test("positive balances distinguish refund debits and zero salaries", () => {
  assert.equal(positive("0.00"), false);
  assert.equal(positive("-200.00"), false);
  assert.equal(positive("0.01"), true);
});

test("agreement display respects effective dates", () => {
  assert.equal(applicableAgreement(profile, "2026-01-31").salary_type, "fixed");
  assert.equal(applicableAgreement(profile, "2026-02-01").salary_type, "percentage");
  assert.equal(applicableAgreement(profile, "2025-12-31"), null);
});

test("draft workflow distinguishes generating from reviewing", () => {
  const actions = payrollActions({ status: "draft" }, permissions("payroll.review"));
  assert.deepEqual(actions, ["submit"]);
  assert.equal(payrollActions({ status: "draft" }, permissions("payroll.generate")).includes("recalculate"), true);
});

test("pending review exposes approval only with approval permission", () => {
  assert.deepEqual(payrollActions({ status: "pending_review" }, permissions("payroll.approve")), ["approve"]);
  assert.deepEqual(payrollActions({ status: "pending_review" }, permissions("payroll.review")), ["return-to-draft"]);
});

test("approved and paid payroll never expose recalculation", () => {
  const can = () => true;
  for (const status of ["approved", "partially_paid", "paid", "cancelled"]) {
    assert.equal(payrollActions({ status, outstanding_amount: "400", payments: [] }, can).includes("recalculate"), false);
  }
});

test("salary payment action requires both outstanding balance and permission", () => {
  assert.equal(payrollActions({ status: "approved", outstanding_amount: "400" }, permissions("payroll.pay")).includes("pay"), true);
  assert.equal(payrollActions({ status: "approved", outstanding_amount: "0.00" }, permissions("payroll.pay")).includes("pay"), false);
  assert.equal(payrollActions({ status: "approved", outstanding_amount: "400" }, () => false).includes("pay"), false);
});

test("payroll with a recorded salary payment cannot offer cancellation", () => {
  assert.equal(payrollActions({ status: "approved", payments: [{ id: 1 }] }, permissions("payroll.correct")).includes("cancel"), false);
});

test("percentage agreement submission explicitly excludes fixed salary", async () => {
  let sent;
  const form = buildForm("primary", { ...context, perform: async (endpoint, payload) => { sent = { endpoint, payload }; } });
  await form.submit({ profile: 1, salary_type: "percentage", fixed_amount: "10000", currency: "AFN", effective_from: "2026-03-01", effective_to: "", reason: "New arrangement" });
  assert.equal(sent.payload.fixed_amount, "0");
  assert.equal("effective_to" in sent.payload, false);
  assert.equal(sent.endpoint, "/v1/salary-agreements/");
});

test("class percentage choices exclude unassigned batches", () => {
  const form = buildForm("classShare", context);
  const field = form.fields.find((item) => item.name === "batch");
  assert.deepEqual(field.options.map((item) => item.value), [3]);
  assert.equal(field.options[0].label, "English A (Not configured)");
  assert.equal(form.initial.percentage, "");
});

const configuredProfile = { ...profile,
  assigned_classes: [
    { id: 3, name: "English A", is_active: true, is_archived: false },
    { id: 4, name: "Computer A", is_active: true, is_archived: false },
    { id: 5, name: "Inactive", is_active: false, is_archived: false },
    { id: 6, name: "Archived", is_active: true, is_archived: true },
  ],
  class_agreements: [
    { id: 20, batch: 3, percentage: "40.00", effective_from: "2020-01-01", effective_to: null, reason: "Original agreement" },
  ],
};

test("class choices put active unconfigured assignments before configured ones", () => {
  const choices = classShareOptions(configuredProfile, "2026-12-04");
  assert.deepEqual(choices.map((item) => [item.value, item.label]), [
    [4, "Computer A (Not configured)"], [3, "English A (Configured)"],
  ]);
  assert.equal(choices[1].agreement.id, 20);
});

test("class choices use the current agreement when history and a future change exist", () => {
  const choices = classShareOptions({ ...configuredProfile, class_agreements: [
    { id: 19, batch: "3", percentage: "30.00", effective_from: "2019-01-01", effective_to: "2019-12-31" },
    { id: 21, batch: 3, percentage: "50.00", effective_from: "2027-01-01", effective_to: null },
    configuredProfile.class_agreements[0],
  ] }, "2026-12-04");
  assert.equal(choices.find((item) => item.value === 3).agreement.percentage, "40.00");
});

test("selecting configured classes loads the percentage, dates and reason and switching clears them", () => {
  const saved = { ...configuredProfile.class_agreements[0], percentage: "0.00", effective_to: "2020-12-31" };
  const form = buildForm("classShare", { ...context, profile: { ...configuredProfile, class_agreements: [saved] } });
  const field = form.fields.find((item) => item.name === "batch");
  assert.deepEqual(field.onChange("3"), {
    percentage: "0.00", effective_from: "2020-01-01", effective_to: "2020-12-31", reason: "Original agreement",
  });
  assert.deepEqual(field.onChange("4"), {
    percentage: "", effective_from: form.initial.effective_from, effective_to: "", reason: "",
  });
  assert.deepEqual(field.onChange(""), field.onChange("4"));
});

test("editing a configured class saves to its existing agreement and clears an optional end date", async () => {
  let sent;
  const form = buildForm("classShare", { ...context, profile: configuredProfile,
    perform: async (endpoint, payload, method) => { sent = { endpoint, payload, method }; },
  });
  await form.submit({ profile: 1, batch: "3", percentage: "45.50", effective_from: "2020-01-01", effective_to: "", reason: "Corrected share" });
  assert.equal(sent.endpoint, "/v1/teacher-class-salaries/20/");
  assert.equal(sent.method, "patch");
  assert.equal(sent.payload.percentage, "45.50");
  assert.equal(sent.payload.effective_to, null);
});

test("a later start date creates a new class percentage version", async () => {
  let sent;
  const form = buildForm("classShare", { ...context, profile: configuredProfile,
    perform: async (endpoint, payload, method) => { sent = { endpoint, payload, method }; },
  });
  await form.submit({ profile: 1, batch: "3", percentage: "50.00", effective_from: "2027-01-01", effective_to: "", reason: "Future agreement" });
  assert.equal(sent.endpoint, "/v1/teacher-class-salaries/");
  assert.equal(sent.method, "post");
  assert.equal(sent.payload.effective_from, "2027-01-01");
});

test("fixed salary teachers can configure class percentages for their active assignments", async () => {
  let sent;
  const fixed = { ...configuredProfile, agreements: [{ salary_type: "fixed", effective_from: "2020-01-01", effective_to: null }] };
  const form = buildForm("classShare", { ...context, profile: fixed,
    perform: async (endpoint, payload, method) => { sent = { endpoint, payload, method }; },
  });
  assert.equal(form.fields.find((field) => field.name === "batch").options.length, 2);
  await form.submit({ profile: 1, batch: "4", percentage: "15", effective_from: "2026-12-04", effective_to: "", reason: "Individual class share" });
  assert.equal(sent.endpoint, "/v1/teacher-class-salaries/");
  assert.equal(sent.method, "post");
});

test("all-class percentage uses one bulk request with active assigned classes and shared dates", async () => {
  const requests = [];
  const form = buildForm("classShare", { ...context, profile: configuredProfile,
    perform: async (endpoint, payload, method) => { requests.push({ endpoint, payload, method }); },
  });
  assert.equal(form.initial.scope, "all");
  assert.equal(form.kind, "classShare");
  await form.submit({ ...form.initial, batch: "999", percentage: "42.75", effective_from: "2026-12-05",
    effective_to: "2027-06-30", reason: "Same share for all classes" });
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0], { endpoint: "/v1/teacher-class-salaries/bulk/", method: "post", payload: {
    profile: 1, percentage: "42.75", effective_from: "2026-12-05", effective_to: "2027-06-30",
    reason: "Same share for all classes", batches: [4, 3],
  } });
});

test("bulk percentage preserves zero and explicitly sends an ongoing end date", async () => {
  let sent;
  const form = buildForm("classShare", { ...context, profile: configuredProfile,
    perform: async (endpoint, payload) => { sent = { endpoint, payload }; },
  });
  await form.submit({ ...form.initial, percentage: "0.00", reason: "No share this term" });
  assert.equal(sent.payload.percentage, "0.00");
  assert.equal(sent.payload.effective_to, null);
  assert.equal("scope" in sent.payload, false);
  assert.equal("batch" in sent.payload, false);
});

test("switching from an individual correction to all classes resets historical fields", () => {
  const form = buildForm("classShare", { ...context, profile: configuredProfile });
  const field = form.fields.find((item) => item.name === "scope");
  assert.deepEqual(field.onChange("all"), { batch: "", percentage: "", effective_from: form.today, effective_to: "", reason: "" });
});

test("single class mode still edits only that class and omits form-only scope", async () => {
  let sent;
  const form = buildForm("classShare", { ...context, profile: configuredProfile,
    perform: async (endpoint, payload, method) => { sent = { endpoint, payload, method }; },
  });
  await form.submit({ ...form.initial, scope: "single", batch: "3", percentage: "40",
    effective_from: "2020-01-01", reason: "Individual correction" });
  assert.equal(sent.endpoint, "/v1/teacher-class-salaries/20/");
  assert.equal(sent.method, "patch");
  assert.equal(sent.payload.batch, "3");
  assert.equal("batches" in sent.payload, false);
  assert.equal("scope" in sent.payload, false);
});

test("a single active class defaults to individual configuration", () => {
  assert.equal(buildForm("classShare", context).initial.scope, "single");
});

test("a bulk save failure propagates once without attempting individual requests", async () => {
  let attempts = 0;
  const failure = new Error("Combined teacher shares exceed 100%");
  const form = buildForm("classShare", { ...context, profile: configuredProfile,
    perform: async () => { attempts++; throw failure; },
  });
  await assert.rejects(form.submit({ ...form.initial, percentage: "50", reason: "Shared percentage" }), failure);
  assert.equal(attempts, 1);
});

const sharedProfile = { ...configuredProfile, class_agreements: [
  configuredProfile.class_agreements[0],
  { ...configuredProfile.class_agreements[0], id: 21, batch: 4 },
] };

test("all classes opens with the saved percentage, start date, end date and reason ready to edit", () => {
  const saved = { ...sharedProfile, class_agreements: sharedProfile.class_agreements.map((agreement) => ({
    ...agreement, effective_to: "2099-12-31",
  })) };
  const form = buildForm("classShare", { ...context, profile: saved });
  assert.deepEqual(form.initial, { profile: 1, scope: "all", batch: "", percentage: "40.00",
    effective_from: "2020-01-01", effective_to: "2099-12-31", reason: "Original agreement" });
  assert.deepEqual(form.sharedDefaults.mixedFields, []);
});

test("switching to all classes reloads their common saved values instead of the individual draft", () => {
  const form = buildForm("classShare", { ...context, profile: sharedProfile });
  const scope = form.fields.find((field) => field.name === "scope");
  assert.deepEqual(scope.onChange("all"), { batch: "", percentage: "40.00", effective_from: "2020-01-01",
    effective_to: "", reason: "Original agreement" });
  assert.deepEqual(scope.onChange("single"), { batch: "", percentage: "", effective_from: form.today,
    effective_to: "", reason: "" });
});

test("editing prefilled all-class settings sends the saved date and updated share in one bulk save", async () => {
  let sent;
  const form = buildForm("classShare", { ...context, profile: sharedProfile,
    perform: async (endpoint, payload, method) => { sent = { endpoint, payload, method }; },
  });
  await form.submit({ ...form.initial, percentage: "45.50", reason: "Updated shared agreement" });
  assert.deepEqual(sent, { endpoint: "/v1/teacher-class-salaries/bulk/", method: "post", payload: {
    profile: 1, percentage: "45.50", effective_from: "2020-01-01", effective_to: null,
    reason: "Updated shared agreement", batches: [4, 3],
  } });
});

test("shared zero percentages are prefilled even when their decimal formatting differs", () => {
  const saved = { ...sharedProfile, class_agreements: sharedProfile.class_agreements.map((agreement, index) => ({
    ...agreement, percentage: index ? "0.00" : "0",
  })) };
  const form = buildForm("classShare", { ...context, profile: saved });
  assert.notEqual(form.initial.percentage, "");
  assert.equal(Number(form.initial.percentage), 0);
  assert.deepEqual(form.sharedDefaults.mixedFields, []);
});

test("mixed percentage and reason fields stay blank while matching saved dates are loaded", () => {
  const saved = { ...sharedProfile, class_agreements: [
    sharedProfile.class_agreements[0],
    { ...sharedProfile.class_agreements[1], percentage: "55.00", reason: "Different agreement" },
  ] };
  const form = buildForm("classShare", { ...context, profile: saved });
  assert.equal(form.initial.percentage, "");
  assert.equal(form.initial.reason, "");
  assert.equal(form.initial.effective_from, "2020-01-01");
  assert.equal(form.initial.effective_to, "");
  assert.deepEqual(form.sharedDefaults.mixedFields, ["percentage", "reason"]);
});

test("different saved start dates default to today without losing other matching settings", () => {
  const saved = { ...sharedProfile, class_agreements: [
    sharedProfile.class_agreements[0],
    { ...sharedProfile.class_agreements[1], effective_from: "2021-01-01" },
  ] };
  const form = buildForm("classShare", { ...context, profile: saved });
  assert.equal(form.initial.percentage, "40.00");
  assert.equal(form.initial.effective_from, form.today);
  assert.equal(form.initial.reason, "Original agreement");
  assert.deepEqual(form.sharedDefaults.mixedFields, ["effective_from"]);
});

test("different end dates are explicitly marked instead of choosing one class's end date", () => {
  const saved = { ...sharedProfile, class_agreements: [
    sharedProfile.class_agreements[0],
    { ...sharedProfile.class_agreements[1], effective_to: "2099-12-31" },
  ] };
  const form = buildForm("classShare", { ...context, profile: saved });
  assert.equal(form.initial.percentage, "40.00");
  assert.equal(form.initial.effective_to, "");
  assert.deepEqual(form.sharedDefaults.mixedFields, ["effective_to"]);
});

test("partly configured classes use fresh shared values instead of copying one class's historical dates", () => {
  const form = buildForm("classShare", { ...context, profile: configuredProfile });
  assert.equal(form.sharedDefaults.configuredCount, 1);
  assert.equal(form.initial.percentage, "");
  assert.equal(form.initial.effective_from, form.today);
  assert.equal(form.initial.reason, "");
});

test("inactive and archived class agreements do not affect common values for active assignments", () => {
  const saved = { ...sharedProfile, class_agreements: [
    ...sharedProfile.class_agreements,
    { id: 22, batch: 5, percentage: "90.00", effective_from: "2021-01-01", reason: "Inactive" },
    { id: 23, batch: 6, percentage: "80.00", effective_from: "2022-01-01", reason: "Archived" },
  ] };
  const form = buildForm("classShare", { ...context, profile: saved });
  assert.equal(form.initial.percentage, "40.00");
  assert.equal(form.initial.effective_from, "2020-01-01");
  assert.equal(form.sharedDefaults.configuredCount, 2);
  assert.deepEqual(form.sharedDefaults.mixedFields, []);
});

test("a teacher without active assigned batches gets a clear explanation and cannot save", () => {
  const form = buildForm("classShare", { ...context, profile: { ...profile, assigned_classes: [
    { id: 3, name: "Inactive", is_active: false, is_archived: false },
  ] } });
  assert.deepEqual(form.fields.find((field) => field.name === "batch").options, []);
  assert.equal(form.disabled, true);
  assert.match(form.emptyMessage, /Assign this teacher to an active batch/);
});

test("paid payroll with new earnings offers an additional payment only with approval and payment permission", () => {
  const record = { status: "paid", additional_earnings: { amount: "400.00", payable_amount: "400.00" } };
  assert.equal(additionalPaymentAction(record, permissions("payroll.approve", "payroll.pay")), "pay-new");
  assert.equal(additionalPaymentAction(record, permissions("payroll.approve")), "include-collections");
  assert.equal(additionalPaymentAction(record, permissions("payroll.pay")), null);
  assert.equal(additionalPaymentAction({ ...record, status: "cancelled" }, () => true), null);
  assert.equal(additionalPaymentAction({ ...record, status: "draft" }, () => true), null);
});

test("additional earnings without a cash balance offer approval instead of a zero payment", () => {
  const record = { status: "approved", additional_earnings: { amount: "100.00", payable_amount: "0.00" } };
  assert.equal(additionalPaymentAction(record, () => true), "include-collections");
  assert.equal(additionalPaymentAction({ ...record, additional_earnings: { amount: "0.00" } }, () => true), null);
});

test("additional payment form uses the server balance after prior payments and submits the reviewed receipt fingerprint", async () => {
  let sent;
  const row = { id: 7, status: "paid", employee_snapshot: { name: "Ahmad" },
    net_payable: "10000.00", paid_amount: "10000.00", outstanding_amount: "0.00", currency: "AFN",
    additional_earnings: { amount: "400.00", payable_amount: "400.00", fingerprint: "a".repeat(64) } };
  const form = buildForm("pay-new", { ...context, row,
    perform: async (endpoint, payload) => { sent = { endpoint, payload }; },
  });
  assert.equal(form.inline, true);
  assert.equal(form.initial.amount_paid, "400.00");
  assert.equal(form.fields.find((field) => field.name === "amount_paid").max, "400.00");
  assert.equal(form.submitLabel, "Approve & record payment");
  assert.deepEqual(form.summary[0], ["Already paid", "10,000.00 AFN"]);
  await form.submit({ ...form.initial, amount_paid: "150.00" }, "retry-safe-request");
  assert.equal(sent.endpoint, "/v1/payroll/7/pay/");
  assert.equal(sent.payload.amount_paid, "150.00");
  assert.equal(sent.payload.include_new_collections, true);
  assert.equal(sent.payload.expected_fingerprint, "a".repeat(64));
  assert.equal(sent.payload.idempotency_key, "retry-safe-request");
});

test("partially paid payroll includes only its unpaid balance plus new earnings in the payment form", () => {
  const row = { id: 7, employee_snapshot: { name: "Ahmad" }, paid_amount: "100.00",
    outstanding_amount: "300.00", currency: "AFN",
    additional_earnings: { amount: "400.00", payable_amount: "700.00", fingerprint: "b".repeat(64) } };
  const additional = buildForm("pay-new", { ...context, row });
  const ordinary = buildForm("pay", { ...context, row });
  assert.equal(additional.initial.amount_paid, "700.00");
  assert.equal(ordinary.initial.amount_paid, "300.00");
  assert.equal(ordinary.inline, true);
  assert.equal(ordinary.submitLabel, "Record payment");
});

test("salary cash requests preserve idempotency identifiers", async () => {
  let sent;
  const row = { id: 7, employee_snapshot: { name: "Ahmad" }, outstanding_amount: "5000.00", currency: "AFN" };
  const form = buildForm("pay", { ...context, row, perform: async (_, payload) => { sent = payload; } });
  await form.submit({ amount_paid: "1000.00", payment_date: "2026-02-01", payment_method: "cash" }, "same-request-id");
  assert.equal(sent.idempotency_key, "same-request-id");
  assert.equal(sent.payment_date, "2026-02-01");
});

test("refund workflow asks for an actual adjustment date and tuition component", () => {
  const form = buildForm("refund", { ...context, row: { id: 9, receipt_number: "PAY-9", allocation: { refundable_amount: "500.00", refundable_tuition: "400.00" } } });
  assert.equal(form.fields.some((item) => item.name === "adjustment_date"), true);
  assert.equal(form.fields.some((item) => item.name === "tuition_amount"), true);
  assert.equal(form.idempotent, true);
});

test("manual collection allocation is never guessed from expected tuition", () => {
  const form = buildForm("allocation", { ...context, row: { id: 9, receipt_number: "PAY-9", amount_paid: "1200", invoice_tuition_charge: "1000", payment_date: "2026-02-05", student_id: 2 } });
  assert.equal(form.initial.tuition_amount, "");
  assert.equal(form.initial.enrollment, "");
});

test("corrections have a separate endpoint and target period date", () => {
  const form = buildForm("correction", { ...context, row: { id: 2, currency: "AFN" }, difference: "400.00" });
  assert.equal(form.endpoint, "/v1/payroll/2/correct/");
  assert.equal(form.fields.some((item) => item.name === "adjustment_date"), true);
});

test("empty optional values are omitted without losing zero amounts", () => {
  assert.deepEqual(cleanPayload({ amount: "0", end: "", active: false, count: 0, note: undefined }), { amount: "0", active: false, count: 0 });
});

test("each new cash operation can create a distinct UUID", () => {
  const first = requestKey();
  assert.match(first, /^[a-f0-9-]{36}$/i);
  assert.notEqual(requestKey(), first);
});
