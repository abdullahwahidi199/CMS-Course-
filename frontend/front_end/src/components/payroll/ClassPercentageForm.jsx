import { useEffect, useId, useRef } from "react";
import { ArrowRight, BookOpen, Check, Layers, LoaderCircle, Percent, UserRound } from "lucide-react";
import CalendarDatePicker from "../shared/CalendarDatePicker";
import { useCalendar } from "../../hooks/useCalendar";
import { applicableAgreement, money } from "./payrollUtils";
import { Button, Modal } from "./PayrollUI";

const inputClass = "w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-cyan-600 focus:ring-4 focus:ring-cyan-100 disabled:bg-slate-100 disabled:text-slate-500";

export default function ClassPercentageForm({ definition, values, busy, error, onChange, onSubmit, onClose }) {
  const { profile, classes, today, sharedDefaults } = definition;
  const { formatDate } = useCalendar("payroll");
  const id = useId();
  const errorRef = useRef(null);
  const all = values.scope === "all";
  const mixed = (field) => all && sharedDefaults.mixedFields.includes(field);
  const selected = all ? classes : classes.filter((item) => String(item.value) === String(values.batch));
  const rate = Number(values.percentage);
  const validRate = String(values.percentage).trim() !== "" && Number.isFinite(rate) && rate >= 0 && rate <= 100;
  const share = validRate ? rate.toLocaleString("en", { maximumFractionDigits: 2 }) + "%" : "—";
  const currency = applicableAgreement(profile)?.currency || "AFN";
  const dateError = values.effective_to && values.effective_to < values.effective_from ? "End date must be on or after the start date." : "";
  const change = (name, value) => onChange(definition.fields.find((field) => field.name === name) || { name }, value);
  const countLabel = selected.length + (selected.length === 1 ? " class" : " classes");

  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);

  return <Modal title={definition.title} onClose={onClose} busy={busy} maxWidth="max-w-4xl">
    <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-cyan-50 text-cyan-700"><UserRound size={21} aria-hidden="true"/></span>
      <div className="min-w-0 flex-1"><p className="break-words font-semibold text-slate-900">{profile.employee_name}</p><p className="mt-0.5 text-xs text-slate-500">Teacher · Tuition collection share</p></div>
      <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">{classes.length} {classes.length === 1 ? "class" : "classes"}</span>
    </div>
    <form onSubmit={onSubmit} className="space-y-5" aria-busy={busy}>
      {error && <div ref={errorRef} tabIndex={-1} role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm leading-6 text-rose-800 outline-none focus:ring-2 focus:ring-rose-200"><p className="font-semibold">Unable to save percentages</p><p>{error}</p></div>}
      {definition.emptyMessage ? <div role="status" className="rounded-xl border border-dashed border-slate-300 bg-white px-5 py-8 text-center"><BookOpen className="mx-auto mb-3 text-slate-400" size={28} aria-hidden="true"/><p className="text-sm leading-6 text-slate-600">{definition.emptyMessage}</p></div> : <>
        <fieldset disabled={busy} className="space-y-3">
          <legend className="mb-1 text-sm font-semibold text-slate-900">Apply percentage to</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {[{ value: "all", label: "All assigned classes", description: "One percentage for every active class", Icon: Layers },
              { value: "single", label: "One class", description: "Configure an individual class", Icon: BookOpen }].map((option) => {
              const { value, label, description, Icon } = option;
              const active = values.scope === value;
              return <label key={value} className={"relative flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition focus-within:ring-4 focus-within:ring-cyan-100 " + (active ? "border-cyan-600 bg-cyan-50/70 dark:bg-cyan-950/60" : "border-slate-200 bg-white hover:border-slate-300")}>
                <input type="radio" name={id + "-scope"} value={value} checked={active} onChange={() => change("scope", value)} className="sr-only"/>
                <Icon size={19} aria-hidden="true" className={"mt-0.5 shrink-0 " + (active ? "text-cyan-700" : "text-slate-400")}/>
                <span className="min-w-0 flex-1"><span className={"block text-sm font-semibold " + (active ? "text-cyan-900" : "text-slate-700")}>{label}</span><span className="mt-1 block text-xs leading-5 text-slate-500">{description}</span></span>
                <span aria-hidden="true" className={"mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border " + (active ? "border-cyan-700 bg-cyan-700 text-white" : "border-slate-300 bg-white")}>{active && <Check size={11}/>}</span>
              </label>;
            })}
          </div>
        </fieldset>
        {all && sharedDefaults.configuredCount > 0 && <div role="status" className="rounded-xl border border-cyan-100 bg-cyan-50 px-4 py-3 text-xs leading-5 text-cyan-900">
          {sharedDefaults.configuredCount < classes.length
            ? <>{sharedDefaults.configuredCount} of {classes.length} classes already configured. Enter the shared percentage, dates and reason to apply to all classes.</>
            : sharedDefaults.mixedFields.length
              ? <>Some saved values differ between classes. Matching values are filled in below; fields marked as different need a shared setting.</>
              : <>Saved values loaded for all {classes.length} {classes.length === 1 ? "class" : "classes"}. You can edit the percentage, dates and reason below.</>}
        </div>}
        <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1fr)_18rem]">
          <div className="space-y-5">
            {!all && <div className="space-y-2"><label htmlFor={id + "-batch"} className="text-sm font-medium text-slate-700">Class</label>
              <select id={id + "-batch"} value={values.batch} required disabled={busy} onChange={(event) => change("batch", event.target.value)} className={inputClass} aria-describedby={id + "-class-hint"}>
                <option value="">Choose an assigned class</option>{classes.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select><p id={id + "-class-hint"} className="text-xs leading-5 text-slate-500">Selecting a configured class loads its saved percentage and dates.</p>
            </div>}
            <section className="rounded-xl border border-cyan-100 bg-white p-4" aria-labelledby={id + "-share-label"}>
              <div className="flex items-start justify-between gap-3">
                <div><label id={id + "-share-label"} htmlFor={id + "-percentage"} className="text-sm font-semibold text-slate-900">Teacher share</label><p id={id + "-share-hint"} className="mt-1 text-xs leading-5 text-slate-500">{mixed("percentage") ? "Saved percentages differ. Enter one percentage for all classes." : <>Percentage of tuition actually collected{all ? " in each class" : ""}.</>}</p></div>
                <span className="rounded-lg bg-cyan-50 p-2 text-cyan-700"><Percent size={18} aria-hidden="true"/></span>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <div className="relative w-44"><input id={id + "-percentage"} name="percentage" type="number" inputMode="decimal" min="0" max="100" step="0.01" required disabled={busy} value={values.percentage} placeholder={mixed("percentage") ? "Varies" : "0"} onChange={(event) => change("percentage", event.target.value)} aria-describedby={id + "-share-hint " + id + "-example"} className={inputClass.replace("text-sm", "text-3xl") + " pr-10 font-semibold tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"}/><span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-xl text-slate-400" aria-hidden="true">%</span></div>
                <div className="flex gap-2" aria-label="Common percentages">{[25, 40, 50].map((preset) => <button key={preset} type="button" disabled={busy} aria-pressed={validRate && rate === preset} onClick={() => change("percentage", String(preset))} className={"rounded-lg border px-3 py-2 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-cyan-100 disabled:opacity-50 " + (validRate && rate === preset ? "border-cyan-300 bg-cyan-50 text-cyan-800" : "border-slate-200 text-slate-600 hover:bg-slate-50")}>{preset}%</button>)}</div>
              </div>
              <p id={id + "-example"} aria-live="polite" className="mt-3 rounded-lg bg-slate-50 px-3 py-2.5 text-xs leading-5 text-slate-600">{validRate ? <>For every <strong className="font-medium text-slate-800">{money("1000", currency)}</strong> collected, the teacher earns <strong className="font-semibold text-cyan-800">{money((rate * 10).toFixed(2), currency)}</strong>.</> : "Enter a percentage from 0 to 100 to preview the teacher’s earnings."}</p>
            </section>
            <fieldset disabled={busy} className="space-y-3">
              <legend className="mb-1 text-sm font-semibold text-slate-900">When should this apply?</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2"><label htmlFor={id + "-from"} className="text-sm font-medium text-slate-700">Starts on</label><CalendarDatePicker id={id + "-from"} name="effective_from" module="payroll" locale="en" value={values.effective_from} required disabled={busy} onChange={(value) => change("effective_from", value)} aria-describedby={mixed("effective_from") ? id + "-start-hint" : undefined} className={inputClass}/>{mixed("effective_from") && <p id={id + "-start-hint"} className="text-xs leading-5 text-slate-500">Saved start dates differ. Choose when the shared percentage should start.</p>}</div>
                <div className="space-y-2"><label htmlFor={id + "-to"} className="text-sm font-medium text-slate-700">Ends on <span className="font-normal text-slate-400">(optional)</span></label><CalendarDatePicker id={id + "-to"} name="effective_to" module="payroll" locale="en" value={values.effective_to} min={values.effective_from} disabled={busy} onChange={(value) => change("effective_to", value)} data-validation-error={dateError} aria-invalid={dateError ? true : undefined} aria-describedby={id + "-end-hint"} className={inputClass}/><p id={id + "-end-hint"} className={"text-xs leading-5 " + (dateError ? "text-rose-600" : "text-slate-500")}>{dateError || (mixed("effective_to") ? "Saved end dates differ. Choose a shared end date, or leave blank to make all ongoing." : "Leave blank for an ongoing percentage.")}</p></div>
              </div>
              <p className="text-xs leading-5 text-slate-500">Keep the saved start date to correct a percentage, or choose a later date to start a new one. Finalized payroll periods are protected.</p>
            </fieldset>
            <div className="space-y-2"><label htmlFor={id + "-reason"} className="text-sm font-medium text-slate-700">Reason for this percentage</label><textarea id={id + "-reason"} name="reason" rows={2} required maxLength={500} value={values.reason} disabled={busy} onChange={(event) => change("reason", event.target.value)} placeholder={mixed("reason") ? "Reasons differ. Enter a shared reason." : "e.g. Agreed tuition share for this term"} className={inputClass} aria-describedby={id + "-reason-hint"}/><p id={id + "-reason-hint"} className="text-xs leading-5 text-slate-500">{mixed("reason") ? "Saved reasons differ. This reason will be used for every class." : "Saved with each class percentage for your salary history."}</p></div>
          </div>
          <aside className="overflow-hidden rounded-xl border border-slate-200 bg-white" aria-labelledby={id + "-review"}>
            <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3"><h3 id={id + "-review"} className="text-sm font-semibold text-slate-900">{all ? "Classes to update" : "Percentage preview"}</h3><span className="text-xs text-slate-500">{countLabel}</span></div>
            {selected.length ? <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto">{selected.map((item) => {
              const agreement = item.agreement;
              const status = !agreement ? "Not configured" : agreement.effective_from > today ? "Scheduled" : agreement.effective_to && agreement.effective_to < today ? "Previous" : "Current";
              return <li key={item.value} className="flex items-center justify-between gap-3 px-4 py-3"><div className="min-w-0"><p className="break-words text-sm font-medium text-slate-800">{item.name}</p><p className="mt-0.5 text-xs text-slate-500">{status}{agreement ? " · " + Number(agreement.percentage) + "%" : ""}</p>{agreement && <p className="mt-0.5 text-xs leading-5 text-slate-500">{formatDate(agreement.effective_from, { locale: "en" })}{agreement.effective_to ? " – " + formatDate(agreement.effective_to, { locale: "en" }) : " · Ongoing"}</p>}{mixed("reason") && agreement?.reason && <p className="mt-1 break-words text-xs leading-5 text-slate-500">{agreement.reason}</p>}</div><div className="flex shrink-0 items-center gap-2"><ArrowRight size={14} className="text-slate-300" aria-hidden="true"/><span className="min-w-12 rounded-lg bg-cyan-50 px-2.5 py-1 text-center text-sm font-semibold tabular-nums text-cyan-800" aria-label={"New share for " + item.name + ": " + share}>{share}</span></div></li>;
            })}</ul> : <div className="px-4 py-8 text-center"><BookOpen size={24} className="mx-auto mb-2 text-slate-300" aria-hidden="true"/><p className="text-xs leading-5 text-slate-500">Choose a class to preview its percentage.</p></div>}
            <div className="space-y-2 border-t border-slate-100 bg-slate-50 px-4 py-3 text-xs leading-5 text-slate-500"><p>{all ? "The percentage and dates apply to every class listed. Configure newly assigned classes separately." : "This change applies to the selected class."}</p><p>Combined teacher shares must stay within 100% per class.</p></div>
          </aside>
        </div>
      </>}
      <div className="flex flex-col gap-3 border-t border-slate-200 pt-4 sm:flex-row sm:items-center sm:justify-between">
        <p aria-live="polite" className="text-xs leading-5 text-slate-500">{selected.length && !definition.disabled ? <>{countLabel}{validRate ? " · " + share + " each" : " selected"}<span className="block">From {formatDate(values.effective_from, { locale: "en" })}</span></> : "Choose an assigned class to continue."}</p>
        <div className="flex gap-2"><Button onClick={onClose} disabled={busy} className="flex-1 sm:flex-none">Cancel</Button><Button primary type="submit" disabled={busy || definition.disabled || !selected.length || Boolean(dateError)} className="flex-1 sm:flex-none">{busy ? <><LoaderCircle size={16} className="animate-spin" aria-hidden="true"/>Saving…</> : all ? "Apply to " + countLabel : "Save percentage"}</Button></div>
      </div>
    </form>
  </Modal>;
}
