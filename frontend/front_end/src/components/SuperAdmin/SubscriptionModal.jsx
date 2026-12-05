import { CalendarClock, Loader2, Printer, Save } from "lucide-react";
import { useMemo, useState } from "react";
import { BRAND } from "../../brand";
import asanlinkLogo from "../../../assets/asanlink_logo_no_bg.png";
import { buildSubscriptionBill } from "./subscriptionBill.js";
import instance from "../../api/axiosInstance";
import { addMonths, formatSubscriptionPrice, getRemainingDays, getSubscriptionStatus, statusLabel, toDateInputValue } from "./subscriptionUtils";
import { ConfirmDialog, Modal, SubscriptionBadge } from "./SuperAdminUi";

const quickExtensions = [
  { label: "Extend 1 Month", months: 1 },
  { label: "Extend 3 Months", months: 3 },
  { label: "Extend 6 Months", months: 6 },
  { label: "Extend 1 Year", months: 12 },
];

export default function SubscriptionModal({ tenant, onClose, onSaved }) {
  const [form, setForm] = useState({
    subscription_expiry: toDateInputValue(tenant?.subscription_expiry),
    subscription_price: tenant?.subscription_price ?? "",
    status: getSubscriptionStatus(tenant?.subscription_expiry) === "expired" ? "expired" : "active",
    subscription_notes: tenant?.subscription_notes || "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);

  const computedStatus = useMemo(() => getSubscriptionStatus(form.subscription_expiry), [form.subscription_expiry]);
  const remainingDays = useMemo(() => getRemainingDays(form.subscription_expiry), [form.subscription_expiry]);

  const updateExpiry = (value) => {
    const status = getSubscriptionStatus(value);
    setForm((current) => ({ ...current, subscription_expiry: value, status: status === "expired" ? "expired" : "active" }));
  };

  const printBill = () => {
    const billWindow = window.open("", "_blank", "width=900,height=1100");
    if (!billWindow) return;
    billWindow.document.write(buildSubscriptionBill({
      tenant,
      subscription: form,
      companyLogo: new URL(asanlinkLogo, window.location.href).href,
      productLogo: new URL(BRAND.assets.printLogo, window.location.origin).href,
    }));
    billWindow.document.close();
    billWindow.focus();
  };

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const response = await instance.patch(`/super-admin/tenants/${tenant.id}/`, form);
      onSaved(response.data);
      onClose();
    } catch (err) {
      setError(err?.response?.data?.detail || err?.response?.data?.subscription_expiry || "Could not update subscription.");
    } finally {
      setSaving(false);
      setConfirmOpen(false);
    }
  };

  const footer = (
    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <button type="button" onClick={onClose} className="rounded-md border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800">
        Cancel
      </button>
      <button type="button" onClick={printBill} className="inline-flex items-center justify-center gap-2 rounded-md border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800">
        <Printer size={16} />
        Print Bill
      </button>
      <button type="button" onClick={() => setConfirmOpen(true)} disabled={saving} className="inline-flex items-center justify-center gap-2 rounded-md bg-cyan-700 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-800 disabled:opacity-60">
        {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
        Save
      </button>
    </div>
  );

  return (
    <>
      <Modal title="Manage Subscription" description={tenant?.name} onClose={onClose} footer={footer}>
        <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
          <aside className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
            <div className="flex items-center gap-3">
              <div className="grid h-11 w-11 place-items-center rounded-md bg-cyan-50 text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300">
                <CalendarClock size={22} />
              </div>
              <div>
                <p className="text-xs font-semibold uppercase text-slate-500 dark:text-slate-400">Subscription Status</p>
                <div className="mt-1"><SubscriptionBadge status={computedStatus} /></div>
              </div>
            </div>
            <dl className="mt-5 grid gap-3 text-sm">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Current Expiry Date</dt>
                <dd className="mt-1 font-semibold text-slate-950 dark:text-white">{tenant?.subscription_expiry || "No expiry set"}</dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">New Expiry Date</dt>
                <dd className="mt-1 font-semibold text-slate-950 dark:text-white">{form.subscription_expiry || "No expiry set"}</dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Remaining Days</dt>
                <dd className="mt-1 font-semibold text-slate-950 dark:text-white">{remainingDays === null ? "Unlimited" : remainingDays}</dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Price</dt>
                <dd className="mt-1 font-semibold text-slate-950 dark:text-white">{formatSubscriptionPrice(form.subscription_price)}</dd>
              </div>
            </dl>
          </aside>

          <div className="space-y-4">
            {error ? <div className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200">{error}</div> : null}
            <label className="block">
              <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">Subscription Expiry Date</span>
              <input
                type="date"
                value={form.subscription_expiry}
                onChange={(event) => updateExpiry(event.target.value)}
                className="mt-2 w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-cyan-700 focus:ring-4 focus:ring-cyan-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:ring-cyan-950"
              />
            </label>

            <label className="block">
              <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">Subscription Price</span>
              <input
                type="number"
                min="0"
                step="0.01"
                value={form.subscription_price}
                onChange={(event) => setForm((current) => ({ ...current, subscription_price: event.target.value }))}
                className="mt-2 w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-cyan-700 focus:ring-4 focus:ring-cyan-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:ring-cyan-950"
                placeholder="0.00"
              />
            </label>

            <fieldset>
              <legend className="text-sm font-semibold text-slate-700 dark:text-slate-200">Status</legend>
              <div className="mt-2 grid grid-cols-2 gap-2 rounded-md border border-slate-200 p-1 dark:border-slate-700">
                {["active", "expired"].map((status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setForm((current) => ({ ...current, status }))}
                    className={`rounded px-3 py-2 text-sm font-semibold ${form.status === status ? "bg-cyan-700 text-white" : "text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800"}`}
                  >
                    {statusLabel(status)}
                  </button>
                ))}
              </div>
            </fieldset>

            <div>
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">Quick Extensions</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {quickExtensions.map((item) => (
                  <button
                    key={item.months}
                    type="button"
                    onClick={() => updateExpiry(addMonths(form.subscription_expiry || tenant?.subscription_expiry, item.months))}
                    className="rounded-md border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="block">
              <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">Notes</span>
              <textarea
                value={form.subscription_notes}
                onChange={(event) => setForm((current) => ({ ...current, subscription_notes: event.target.value }))}
                rows={4}
                className="mt-2 w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-cyan-700 focus:ring-4 focus:ring-cyan-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:ring-cyan-950"
                placeholder="Optional internal notes"
              />
            </label>
          </div>
        </div>
      </Modal>
      {confirmOpen ? (
        <ConfirmDialog
          title="Save subscription changes?"
          message="The tenant access check uses this expiry date, so the change will affect access on the next protected route check."
          confirmLabel="Save"
          onCancel={() => setConfirmOpen(false)}
          onConfirm={save}
          loading={saving}
        />
      ) : null}
    </>
  );
}
