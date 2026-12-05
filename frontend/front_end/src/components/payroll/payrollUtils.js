import { toShamsi } from "../../utils/calendar.js";

export function money(value, currency = "AFN") {
  const source = String(value ?? "0");
  if (!/^-?\d+(\.\d{1,2})?$/.test(source)) return "—";
  const [whole, fraction = ""] = source.split(".");
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + "." + fraction.padEnd(2, "0") + (currency ? " " + currency : "");
}

export function positive(value) {
  return /^\d+(\.\d+)?$/.test(String(value)) && /[1-9]/.test(String(value));
}

export function todayISO() {
  const date = new Date();
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kabul", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

export function currentPeriod(calendar) {
  const current = new Date();
  const shamsi = toShamsi(current);
  return calendar === "shamsi"
    ? { month: shamsi.month, year: shamsi.year, period_calendar: calendar }
    : { month: current.getMonth() + 1, year: current.getFullYear(), period_calendar: "gregorian" };
}

export function applicableAgreement(profile, day = todayISO()) {
  return (profile?.agreements || []).find((agreement) =>
    agreement.effective_from <= day && (!agreement.effective_to || agreement.effective_to >= day),
  ) || null;
}

export function classShareOptions(profile, day = todayISO()) {
  return (profile.assigned_classes || [])
    .filter((batch) => batch.is_active === true && !batch.is_archived)
    .map((batch) => {
      const agreements = (profile.class_agreements || [])
        .filter((agreement) => String(agreement.batch) === String(batch.id))
        .sort((a, b) => b.effective_from.localeCompare(a.effective_from) || b.id - a.id);
      const agreement = agreements.find((item) =>
        item.effective_from <= day && (!item.effective_to || item.effective_to >= day),
      ) || agreements[0] || null;
      return { value: batch.id, name: batch.name, label: batch.name + (agreement ? " (Configured)" : " (Not configured)"), agreement };
    })
    .sort((a, b) => Number(Boolean(a.agreement)) - Number(Boolean(b.agreement)) || a.label.localeCompare(b.label, undefined, { numeric: true }));
}

export function classShareDefaults(classes, day = todayISO()) {
  const values = { percentage: "", effective_from: day, effective_to: "", reason: "" };
  const agreements = classes.map((item) => item.agreement).filter(Boolean);
  const mixedFields = [];
  if (classes.length && agreements.length === classes.length) {
    for (const field of Object.keys(values)) {
      const saved = agreements[0][field] ?? "";
      const same = agreements.every((agreement) => field === "percentage"
        ? Number(agreement[field]) === Number(saved)
        : (agreement[field] ?? "") === saved);
      if (same) values[field] = saved;
      else mixedFields.push(field);
    }
  }
  return { values, configuredCount: agreements.length, mixedFields };
}

export function payrollActions(record, can) {
  const actions = [];
  if (record.status === "draft") {
    if (can("payroll.generate")) actions.push("recalculate");
    if (can("payroll.review")) actions.push("submit");
  }
  if (record.status === "pending_review") {
    if (can("payroll.review")) actions.push("return-to-draft");
    if (can("payroll.approve")) actions.push("approve");
  }
  if (["approved", "partially_paid"].includes(record.status) && positive(record.outstanding_amount) && can("payroll.pay")) actions.push("pay");
  if (["approved", "partially_paid", "paid"].includes(record.status)) actions.push("reconcile");
  if (["draft", "pending_review", "approved"].includes(record.status) && !record.payments?.length && can("payroll.correct")) actions.push("cancel");
  if (can("payroll.print")) actions.push("receipt");
  return actions;
}

export function additionalPaymentAction(record, can) {
  if (!["approved", "partially_paid", "paid"].includes(record.status)
      || !positive(record.additional_earnings?.amount) || !can("payroll.approve")) return null;
  return can("payroll.pay") && positive(record.additional_earnings.payable_amount) ? "pay-new" : "include-collections";
}

export function requestKey() {
  if (globalThis.crypto.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export function cleanPayload(values) {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== "" && value !== undefined));
}
