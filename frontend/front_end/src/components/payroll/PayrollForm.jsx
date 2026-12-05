import { useRef, useState } from "react";
import { formatApiError } from "../../utils/apiErrors";
import { requestKey } from "./payrollUtils";
import CalendarDatePicker from "../shared/CalendarDatePicker";
import { Button, Modal, Panel } from "./PayrollUI";
import ClassPercentageForm from "./ClassPercentageForm";

export default function PayrollForm({ definition, onClose, onBusyChange, onRefresh }) {
  const [values, setValues] = useState(definition.initial || {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const attempt = useRef(null);
  function changeField(field, value) {
    setValues((previous) => ({ ...previous, [field.name]: value,
      ...(field.name === "profile" ? { advance: "" } : {}),
      ...(field.onChange?.(value, previous) || {}) }));
  }
  async function submit(event) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    const signature = JSON.stringify(values);
    if (!attempt.current || attempt.current.signature !== signature) attempt.current = { signature, key: requestKey() };
    try { await definition.submit(values, attempt.current.key); }
    catch (failure) { setError(formatApiError(failure)); }
    finally { inFlight.current = false; setBusy(false); onBusyChange?.(false); }
  }
  if (definition.kind === "classShare") return <ClassPercentageForm definition={definition} values={values}
    busy={busy} error={error} onChange={changeField} onSubmit={submit} onClose={onClose}/>;
  const content = <>
    {definition.description && <p className="text-sm leading-6 text-slate-600">{definition.description}</p>}
    {definition.emptyMessage && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{definition.emptyMessage}</p>}
    {definition.summary && <dl className="mb-5 grid gap-3 rounded-xl bg-cyan-50 p-4 sm:grid-cols-3">{definition.summary.map(([label, value]) =>
      <div key={label}><dt className="text-xs text-cyan-800">{label}</dt><dd className="mt-1 text-lg font-semibold text-slate-900">{value}</dd></div>)}</dl>}
    <form onSubmit={submit} className="space-y-5">
      {error && <div role="alert" className="space-y-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"><p>{error}</p>{onRefresh && <Button onClick={onRefresh} disabled={busy}>Refresh payroll</Button>}</div>}
      <div className="grid gap-4 sm:grid-cols-2">
        {definition.fields.filter((field) => !field.hidden?.(values)).map((field) => {
          const options = typeof field.options === "function" ? field.options(values) : field.options;
          const shared = { id: "payroll-" + field.name, name: field.name, value: values[field.name] ?? "", disabled: busy || field.disabled,
            required: field.required !== false, onChange: (event) => changeField(field, event.target.value),
            className: "w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-cyan-600 focus:ring-2 focus:ring-cyan-100 disabled:bg-slate-100" };
          return <label key={field.name} htmlFor={shared.id} className={"space-y-1.5 text-sm " + (field.type === "textarea" ? "sm:col-span-2" : "")}>
            <span className="font-medium text-slate-700">{field.label}{field.required === false ? " (optional)" : ""}</span>
            {options ? <select {...shared}><option value="">Select…</option>{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
              : field.type === "textarea" ? <textarea {...shared} rows={3} maxLength={500}/>
              : field.type === "date" ? <CalendarDatePicker {...shared} module="payroll" locale="en" onChange={(value) => changeField(field, value)}/>
              : <input {...shared} type={field.type || "text"} min={field.min} max={field.max} step={field.step} maxLength={field.maxLength} />}
            {field.hint && <span className="block text-xs leading-5 text-slate-500">{field.hint}</span>}
          </label>;
        })}
      </div>
      <div className="flex justify-end gap-2 border-t border-slate-200 pt-4"><Button onClick={onClose} disabled={busy}>Cancel</Button><Button primary type="submit" disabled={busy || definition.disabled}>{busy ? "Saving…" : definition.submitLabel || "Save"}</Button></div>
    </form>
  </>;
  return definition.inline ? <Panel title={definition.title}><div className="space-y-5">{content}</div></Panel>
    : <Modal title={definition.title} onClose={onClose} busy={busy}>{content}</Modal>;
}
