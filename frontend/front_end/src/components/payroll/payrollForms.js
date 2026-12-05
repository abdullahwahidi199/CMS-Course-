import { applicableAgreement, classShareDefaults, classShareOptions, cleanPayload, money, todayISO } from "./payrollUtils.js";

const reason = { name: "reason", label: "Reason", type: "textarea" };
const dateField = (name, label) => ({ name, label, type: "date" });
const cash = (name = "amount_paid", label = "Amount") => ({ name, label, type: "number", min: "0.01", step: "0.01" });
const currency = { name: "currency", label: "Currency", maxLength: 3 };
const reference = { name: "reference_number", label: "Transaction / reference number", required: false, maxLength: 100 };

export function buildForm(kind, context) {
  const { row, options, profiles, advances = [], perform, can } = context;
  const profile = context.profile || profiles.find((item) => item.id === row?.profile);
  const today = todayISO();
  const profileOptions = profiles.map((item) => ({ value: item.id, label: item.employee_name + " · " + item.category }));
  const employee = { name: "profile", label: "Employee", options: profileOptions };
  const method = { name: "payment_method", label: "Payment method", options: (options.payment_methods || []).map((item) => ({ value: item.value, label: item.label })) };
  let definition;
  if (kind === "profile") {
    const existingTeachers = new Set(profiles.map((item) => item.teacher));
    const existingStaff = new Set(profiles.map((item) => item.staff));
    definition = {
      title: "Add salary profile", initial: { employee: "" },
      description: "Choose an existing teacher or staff member. Configure the salary agreement after creating the profile.",
      fields: [{ name: "employee", label: "Employee", options: [
        ...(options.teachers || []).filter((item) => !existingTeachers.has(item.id)).map((item) => ({ value: "teacher:" + item.id, label: item.full_name + " · Teacher" })),
        ...(options.staff || []).filter((item) => !existingStaff.has(item.id)).map((item) => ({ value: "staff:" + item.id, label: item.name + " · " + item.role })),
      ] }],
      endpoint: "/v1/salary-profiles/",
      payload(values) { const [category, id] = values.employee.split(":"); return { [category]: Number(id) }; },
    };
  } else if (kind === "primary") {
    const current = applicableAgreement(profile) || profile.agreements?.[0];
    definition = {
      title: "Configure salary · " + profile.employee_name,
      description: "Each new agreement preserves the previous version and closes its date range. A finalized period requires a separate correction.",
      initial: { profile: profile.id, salary_type: current?.salary_type || "fixed", fixed_amount: current?.fixed_amount || "", currency: current?.currency || "AFN", effective_from: today, effective_to: "", reason: "" },
      fields: [{ ...employee, disabled: true },
        { name: "salary_type", label: "Salary type", options: [
          { value: "fixed", label: "Fixed monthly" }, ...(profile.category === "teacher" ? [{ value: "percentage", label: "Percentage of tuition collected" }] : []),
        ] },
        { ...cash("fixed_amount", "Monthly salary"), min: "0", hidden: (values) => values.salary_type !== "fixed" },
        currency, dateField("effective_from", "Effective from"), { ...dateField("effective_to", "Effective to"), required: false }, reason],
      endpoint: "/v1/salary-agreements/",
      payload: (values) => ({ ...cleanPayload(values), fixed_amount: values.salary_type === "percentage" ? "0" : values.fixed_amount }),
    };
  } else if (kind === "classShare") {
    const classes = classShareOptions(profile);
    const sharedDefaults = classShareDefaults(classes, today);
    const blankValues = { percentage: "", effective_from: today, effective_to: "", reason: "" };
    const scope = classes.length > 1 ? "all" : "single";
    const selectedAgreement = (batch) => classes.find((item) => String(item.value) === String(batch))?.agreement;
    definition = {
      kind: "classShare", profile, classes, today, sharedDefaults,
      title: "Configure class percentages",
      description: "Set the same tuition share for all assigned classes, or adjust one class individually.",
      emptyMessage: classes.length ? "" : "No active assigned classes. Assign this teacher to an active batch in Batch Management first.",
      disabled: !classes.length,
      initial: { profile: profile.id, scope, batch: "", ...(scope === "all" ? sharedDefaults.values : blankValues) },
      fields: [{ name: "scope", onChange: (nextScope) => ({ batch: "", ...(nextScope === "all" ? sharedDefaults.values : blankValues) }) },
        { ...employee, disabled: true },
        { name: "batch", label: "Class", options: classes, onChange: (batch) => {
          const agreement = selectedAgreement(batch);
          return { percentage: agreement?.percentage ?? "", effective_from: agreement?.effective_from || today,
            effective_to: agreement?.effective_to || "", reason: agreement?.reason || "" };
        } },
        { ...cash("percentage", "Teacher share (%)"), min: "0", max: "100" },
        dateField("effective_from", "Effective from"), { ...dateField("effective_to", "Effective to"), required: false }, reason],
      endpoint: "/v1/teacher-class-salaries/",
      request: (values) => {
        if (values.scope === "all") return { endpoint: "/v1/teacher-class-salaries/bulk/", method: "post" };
        const agreement = selectedAgreement(values.batch);
        const editing = agreement && values.effective_from <= agreement.effective_from;
        return { endpoint: "/v1/teacher-class-salaries/" + (editing ? agreement.id + "/" : ""), method: editing ? "patch" : "post" };
      },
      payload: (values) => {
        const { scope, batch, ...shared } = values;
        return { ...cleanPayload(shared), ...(scope === "all" ? { batches: classes.map((item) => item.value) } : { batch }),
          effective_to: values.effective_to || null };
      },
    };
  } else if (kind === "closePrimary" || kind === "closeShare") {
    definition = {
      title: "End agreement", description: "Historical salary records and class assignments remain available. Only dates outside finalized payroll can change.",
      initial: { effective_to: today, reason: "" }, fields: [dateField("effective_to", "Last effective date"), reason],
      endpoint: "/v1/" + (kind === "closePrimary" ? "salary-agreements" : "teacher-class-salaries") + "/" + row.id + "/close/",
    };
  } else if (kind === "status") {
    definition = { title: profile.is_active ? "Deactivate salary profile" : "Activate salary profile",
      description: "End active and scheduled salary agreements before deactivating a profile.",
      initial: { reason: "" }, fields: [reason], endpoint: "/v1/salary-profiles/" + profile.id + "/set-status/",
      payload: (values) => ({ ...values, is_active: !profile.is_active }) };
  } else if (kind === "pay" || kind === "pay-new") {
    const includeNew = kind === "pay-new";
    const due = includeNew ? row.additional_earnings.payable_amount : row.outstanding_amount;
    definition = {
      title: (includeNew ? "Record additional salary payment · " : "Record salary payment · ") + row.employee_snapshot.name,
      description: includeNew ? "Approve the new collection earnings and record this payment. Earlier payments are already deducted from the amount due."
        : "Record a payment against the remaining approved salary.",
      inline: true,
      summary: [
        ["Already paid", money(row.paid_amount || "0", row.currency)],
        ...(includeNew ? [["New earnings", money(row.additional_earnings.amount, row.currency)]] : []),
        ["Amount due", money(due, row.currency)],
      ],
      initial: { amount_paid: due, payment_date: today, payment_method: "cash", reference_number: "", notes: "" },
      fields: [{ ...cash(), max: due, hint: "Enter the full balance or a smaller amount for a partial payment." },
        dateField("payment_date", "Payment date"), method, reference,
        { name: "notes", label: "Notes", type: "textarea", required: false }],
      endpoint: "/v1/payroll/" + row.id + "/pay/", idempotent: true,
      submitLabel: includeNew ? "Approve & record payment" : "Record payment",
      payload: (values) => ({ ...cleanPayload(values), ...(includeNew ? {
        include_new_collections: true, expected_fingerprint: row.additional_earnings.fingerprint,
      } : {}) }),
    };
  } else if (kind === "advance") {
    definition = {
      title: "Issue salary advance", description: "An advance is money paid now. Schedule its recovery from future payroll separately.",
      initial: { profile: profile?.id || "", amount_paid: "", currency: "AFN", advance_date: today, payment_method: "cash", reference_number: "", reason: "" },
      fields: [employee, cash(), currency, dateField("advance_date", "Advance date"), method, reference, reason],
      endpoint: "/v1/salary-advances/", idempotent: true,
    };
  } else if (kind === "adjustment" || kind === "recovery") {
    const recovery = kind === "recovery";
    const initialProfile = recovery ? row.profile : profile?.id || "";
    definition = {
      title: recovery ? "Schedule advance recovery" : "Add bonus or deduction",
      description: "Adjustments must be approved before payroll includes them. Advance recoveries reserve the outstanding advance balance.",
      initial: { profile: initialProfile, kind: recovery ? "recovery" : "bonus", advance: recovery ? row.id : "", amount_paid: "", currency: recovery ? row.currency : "AFN", adjustment_date: today, reason: "" },
      fields: [{ ...employee, disabled: recovery },
        { name: "kind", label: "Adjustment type", disabled: recovery, options: [
          { value: "bonus", label: "Bonus / allowance" }, { value: "deduction", label: "Deduction" },
          ...(can("payroll.manage_advances") ? [{ value: "recovery", label: "Advance recovery" }] : []),
        ] },
        { name: "advance", label: "Advance", disabled: recovery, hidden: (values) => values.kind !== "recovery",
          options: (values) => (recovery ? [row] : advances).filter((item) => String(item.profile) === String(values.profile)).map((item) => ({ value: item.id, label: "#" + item.id + " · Available " + item.balances.available_to_schedule + " " + item.currency })) },
        cash(), currency, dateField("adjustment_date", "Target payroll date"), reason],
      endpoint: "/v1/payroll-adjustments/",
      payload: (values) => cleanPayload({ ...values, advance: values.kind === "recovery" ? values.advance : undefined }),
    };
  } else if (kind === "allocation") {
    definition = {
      title: "Review tuition allocation · " + row.receipt_number,
      description: "Collected on " + row.payment_date + ": " + row.amount_paid + ". Identify the actual tuition component. Other fees do not earn a teacher share. The original receipt remains unchanged.",
      initial: { enrollment: row.enrollment || row.original_enrollment || "", tuition_amount: "", currency: row.suggested_currency || "AFN", reason: "", legacy_tuition_override: "false" },
      fields: [{ name: "enrollment", label: "Original enrollment", disabled: Boolean(row.enrollment || row.original_enrollment),
        options: (options.enrollments || []).filter((item) => item.student_id === row.student_id).map((item) => ({ value: item.id, label: item.student__name + " · " + item.batch__name })) },
        { name: "legacy_tuition_override", label: "Original invoice tuition split", hidden: () => Number(row.invoice_tuition_charge) !== 0,
          options: [{ value: "false", label: "Use recorded tuition amount" }, { value: "true", label: "Legacy split missing: original tuition verified" }],
          hint: "Use legacy review only after verifying the original receipt. The reason and unchanged invoice amounts remain in the audit snapshot." },
        { ...cash("tuition_amount", "Eligible tuition collected"), min: "0", max: row.amount_paid }, currency, reason],
      endpoint: "/v1/payroll-collections/" + row.id + "/allocate/",
      payload: (values) => cleanPayload({ ...values, legacy_tuition_override: values.legacy_tuition_override === "true" }),
    };
  } else if (kind === "refund") {
    definition = {
      title: "Refund or reverse · " + row.receipt_number,
      description: "The original collection is retained. The actual adjustment date determines the payroll period for reversing the original teacher share.",
      initial: { kind: "refund", amount_paid: "", tuition_amount: "", adjustment_date: today, reference_number: "", reason: "" },
      fields: [{ name: "kind", label: "Adjustment type", options: [{ value: "refund", label: "Refund" }, { value: "reversal", label: "Reversal" }, { value: "cancellation", label: "Cancellation" }] },
        { ...cash(), max: row.allocation?.refundable_amount }, { ...cash("tuition_amount", "Tuition component of adjustment"), min: "0", max: row.allocation?.refundable_tuition },
        dateField("adjustment_date", "Actual refund / reversal date"), reference, reason],
      endpoint: "/v1/payroll-collections/" + row.id + "/adjust/", idempotent: true,
    };
  } else if (kind === "correction") {
    definition = {
      title: "Request historical correction",
      description: "The source payroll remains unchanged. The difference of " + context.difference + " " + row.currency + " will become a separate adjustment, requiring approval in a later open payroll period.",
      initial: { adjustment_date: today, reason: "" },
      fields: [dateField("adjustment_date", "Date in later open payroll period"), reason],
      endpoint: "/v1/payroll/" + row.id + "/correct/",
    };
  } else {
    const labels = { recalculate: "Recalculate Draft payroll", "return-to-draft": "Return payroll to Draft", cancel: "Cancel payroll", "cancel-adjustment": "Cancel adjustment" };
    const path = kind === "cancel-adjustment" ? "payroll-adjustments" : "payroll";
    definition = { title: labels[kind], description: "Provide a reason for the audit history.", initial: { reason: "" }, fields: [reason],
      endpoint: "/v1/" + path + "/" + row.id + "/" + (kind === "cancel-adjustment" ? "cancel" : kind) + "/" };
  }
  return { ...definition, submit: (values, key) => {
    const request = definition.request?.(values) || { endpoint: definition.endpoint, method: "post" };
    return perform(request.endpoint, {
      ...(definition.payload ? definition.payload(values) : cleanPayload(values)),
      ...(definition.idempotent ? { idempotency_key: key } : {}),
    }, request.method);
  } };
}
