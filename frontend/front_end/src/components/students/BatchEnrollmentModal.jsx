import ValidatedForm from "../shared/ValidatedForm";
import { useEffect, useState } from "react";
import { BookOpen, Plus, X } from "lucide-react";
import instance from "../../api/axiosInstance";
import { formatApiError } from "../../utils/apiErrors";
import { formatBatchLabel } from "../../utils/batchLabel";
import CalendarDatePicker from "../shared/CalendarDatePicker";

const openStatuses = new Set(["active", "pending", "suspended"]);
const fieldClass = "w-full rounded-md border border-gray-200 px-3 py-2 text-sm focus:border-cyan-600";

export default function BatchEnrollmentModal({ student, batches, onClose, onSaved }) {
  const [profile, setProfile] = useState(student);
  const [selected, setSelected] = useState([]);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [remarks, setRemarks] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    let cancelled = false;
    instance.get(`/students/${student.id}/`).then(({ data }) => {
      if (!cancelled) setProfile(data);
    }).catch((reason) => {
      if (!cancelled) setError(formatApiError(reason, "Could not load enrollments."));
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [student.id]);
  useEffect(() => {
    const handleKey = (event) => { if (event.key === "Escape" && !saving) onClose(); };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [onClose, saving]);
  const enrollments = [...(profile.current_enrollments || []), ...(profile.previous_enrollments || [])].filter((item) => openStatuses.has(item.status) && !item.is_archived);
  const occupied = new Set(enrollments.map((item) => String(item.batch)));
  const available = batches.filter((batch) => batch.course && batch.is_active !== false && !batch.is_archived && !occupied.has(String(batch.id)));
  const canEnroll = profile.is_active && !profile.is_archived && profile.user_is_active !== false;
  const changeStatus = async (enrollment, action) => {
    setSaving(true); setError(""); setMessage("");
    try {
      await instance.post(`/enrollments/${enrollment.id}/${action}/`);
      const { data } = await instance.get(`/students/${student.id}/`);
      setProfile(data);
      setMessage(`${formatBatchLabel(enrollment)} enrollment ${action === "complete" ? "completed" : "dropped"}.`);
      await onSaved();
    } catch (reason) { setError(formatApiError(reason, "Could not update this enrollment.")); }
    finally { setSaving(false); }
  };
  const submit = async (event) => {
    event.preventDefault();
    if (!selected.length) { setError("Select at least one batch."); return; }
    setSaving(true); setError("");
    try {
      await instance.post("/enrollments/", selected.map((batch) => ({ student: student.id, batch: Number(batch), enrollment_date: date, remarks, status: "active" })));
      await onSaved(); onClose();
    } catch (reason) { setError(formatApiError(reason, "Could not add the selected batches.")); }
    finally { setSaving(false); }
  };
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-900/40 p-4">
    <section role="dialog" aria-modal="true" aria-labelledby="batch-enrollment-title" className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-md bg-white p-5 shadow-xl">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div><h2 id="batch-enrollment-title" className="flex items-center gap-2 text-lg font-semibold"><BookOpen size={20} /> Manage batches</h2><p className="mt-1 text-sm text-gray-500">{student.name} - Each batch has its own attendance, exams, and billing.</p></div>
        <button type="button" aria-label="Close batch enrollment" autoFocus disabled={saving} onClick={onClose}><X size={20} /></button>
      </div>
      {error && <p role="alert" className="mb-3 rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {message && <p role="status" className="mb-3 rounded-md bg-emerald-50 p-3 text-sm text-emerald-700">{message}</p>}
      {loading ? <p className="py-6 text-sm text-gray-500">Loading enrollments...</p> : <>
        <h3 className="mb-2 text-sm font-semibold">Current enrollments</h3>
        <div className="mb-5 space-y-2">
          {enrollments.length ? enrollments.map((enrollment) => <div key={enrollment.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-gray-200 p-3">
            <div><p className="text-sm font-medium">{formatBatchLabel(enrollment)}</p><p className="text-xs capitalize text-gray-500">{enrollment.status}</p></div>
            <div className="flex gap-2"><button type="button" disabled={saving} onClick={() => changeStatus(enrollment, "complete")} className="rounded border border-gray-200 px-2 py-1 text-xs disabled:opacity-50">Complete</button><button type="button" disabled={saving} onClick={() => changeStatus(enrollment, "drop")} className="rounded border border-gray-200 px-2 py-1 text-xs disabled:opacity-50">Drop</button></div>
          </div>) : <p className="text-sm text-gray-500">No current enrollments.</p>}
        </div>
        <ValidatedForm onSubmit={submit}><fieldset disabled={saving || !canEnroll}>
          <legend className="mb-2 text-sm font-semibold">Add to batches</legend>
          <p className="mb-3 text-xs text-gray-500">Select one or more batches. Existing enrollments continue independently.</p>
          {!canEnroll && <p className="mb-3 text-sm text-amber-700">Activate this student before adding a batch.</p>}
          <div className="mb-4 max-h-52 space-y-2 overflow-y-auto rounded-md border border-gray-200 p-3">
            {available.length ? available.map((batch) => <label key={batch.id} className="flex cursor-pointer items-center gap-3 text-sm"><input type="checkbox" value={batch.id} checked={selected.includes(String(batch.id))} onChange={(event) => setSelected((current) => event.target.checked ? [...current, String(batch.id)] : current.filter((id) => id !== String(batch.id)))} />{formatBatchLabel(batch)}</label>) : <p className="text-sm text-gray-500">No additional active batches available.</p>}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm"><span className="mb-1 block font-medium">Enrollment date</span><CalendarDatePicker required module="admissions" className={fieldClass} value={date} onChange={setDate} /></label>
            <label className="text-sm"><span className="mb-1 block font-medium">Remarks</span><input className={fieldClass} value={remarks} onChange={(event) => setRemarks(event.target.value)} /></label>
          </div>
          <div className="mt-5 flex justify-end"><button type="submit" disabled={saving || !selected.length || !canEnroll} className="inline-flex items-center gap-2 rounded-md bg-cyan-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><Plus size={16} />{saving ? "Saving..." : `Add ${selected.length || ""} batch${selected.length === 1 ? "" : "es"}`}</button></div>
        </fieldset></ValidatedForm>
      </>}
    </section>
  </div>;
}
