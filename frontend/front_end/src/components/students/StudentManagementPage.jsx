import ToastMessage from "../shared/ToastMessage.jsx";
import { useToast, useToastState } from "../../hooks/useToast.js";
import StudentDetailsDrawer from "./StudentDetailsDrawer";
import BatchEnrollmentModal from "./BatchEnrollmentModal";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpCircle,
  BookOpen,
  Eye,
  Filter,
  Pencil,
  RefreshCcw,
  RotateCcw,
  Save,
  UserPlus,
  XCircle,
} from "lucide-react";
import { Link } from "react-router-dom";
import DataTable from "../shared/DataTable";
import PageHeader from "../shared/PageHeader";
import CalendarDatePicker from "../shared/CalendarDatePicker";
import instance from "../../api/axiosInstance";
import { formatApiError } from "../../utils/apiErrors";
import { formatBatchLabel, formatStudentBatches } from "../../utils/batchLabel";

const emptyDetail = {
  student: null,
  invoices: [],
  payments: [],
  ledger: [],
  assessmentResults: [],
  submissions: [],
  promotions: [],
};

const today = () => new Date().toISOString().slice(0, 10);

const defaultFilters = {
  batch: "",
  course: "",
  enrollment_start: "",
  enrollment_end: "",
  status: "all",
  archived: "active",
  payment_status: "all",
  remaining_fee: "all",
  min_outstanding: "",
  max_outstanding: "",
};

function normalizeList(data) {
  return Array.isArray(data) ? data : data?.results || [];
}

function filterParams(filters) {
  return Object.fromEntries(
    Object.entries(filters).filter(
      ([, value]) => value !== "" && value !== "all",
    ),
  );
}

function money(value) {
  return Number(value || 0).toFixed(2);
}

function inputClass() {
  return "w-full rounded-md border border-gray-200 px-3 py-2 text-sm outline-none focus:border-cyan-600";
}

function Field({ label, children }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-gray-700">{label}</span>
      {children}
    </label>
  );
}

function EditStudentModal({ student, onClose, onSaved }) {
  const [form, setForm] = useState({
    first_name: student.first_name || student.name?.split(" ")?.[0] || "",
    last_name:
      student.last_name || student.name?.split(" ")?.slice(1).join(" ") || "",
    email: student.email || "",
    phone: student.phone || "",
    f_name: student.f_name || "",
    parent_mobile_number: student.parent_mobile_number || "",
    address: student.address || "",
    is_active: student.is_active,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await instance.patch(`/students/${student.id}/`, form);
      await onSaved();
      onClose();
    } catch (err) {
      setError(formatApiError(err, "Could not update student."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-900/40 p-4">
      <form
        onSubmit={submit}
        className="w-full max-w-2xl rounded-md bg-white p-5 shadow-xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-gray-900">Edit Student</h2>
          <button type="button" onClick={onClose} className="text-gray-500">
            <XCircle size={20} />
          </button>
        </div>
        {error ? (
          <ToastMessage message={error} type="error" />
        ) : null}
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="First Name">
            <input
              className={inputClass()}
              value={form.first_name}
              onChange={(event) =>
                setForm({ ...form, first_name: event.target.value })
              }
            />
          </Field>
          <Field label="Last Name">
            <input
              className={inputClass()}
              value={form.last_name}
              onChange={(event) =>
                setForm({ ...form, last_name: event.target.value })
              }
            />
          </Field>
          <Field label="Email">
            <input
              className={inputClass()}
              type="email"
              value={form.email}
              onChange={(event) =>
                setForm({ ...form, email: event.target.value })
              }
            />
          </Field>
          <Field label="Phone">
            <input
              className={inputClass()}
              value={form.phone}
              onChange={(event) =>
                setForm({ ...form, phone: event.target.value })
              }
            />
          </Field>
          <Field label="Guardian">
            <input
              className={inputClass()}
              value={form.f_name}
              onChange={(event) =>
                setForm({ ...form, f_name: event.target.value })
              }
            />
          </Field>
          <Field label="Parent Mobile">
            <input
              className={inputClass()}
              value={form.parent_mobile_number}
              onChange={(event) =>
                setForm({ ...form, parent_mobile_number: event.target.value })
              }
            />
          </Field>
          <div className="md:col-span-2">
            <Field label="Address">
              <input
                className={inputClass()}
                value={form.address}
                onChange={(event) =>
                  setForm({ ...form, address: event.target.value })
                }
              />
            </Field>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-gray-200 px-4 py-2 text-sm font-semibold text-gray-700"
          >
            Cancel
          </button>
          <button
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-md bg-cyan-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
          >
            <Save size={16} /> Save
          </button>
        </div>
      </form>
    </div>
  );
}

function PromoteStudentModal({
  students,
  batches,
  onClose,
  onPromote,
  promoting,
  error,
}) {
  const [form, setForm] = useState({
    source_enrollments: Object.fromEntries((students || []).map((student) => [student.id, student.current_enrollments?.length === 1 ? String(student.current_enrollments[0].id) : ""])),
    new_batch: "",
    promotion_date: today(),
    remarks: "",
  });
  const selectedStudents = students || [];

  const availableBatches = batches.filter(
    (batch) =>
      batch.is_active !== false && !batch.is_archived &&
      !selectedStudents.some((student) => student.current_enrollments?.some((enrollment) => String(enrollment.batch) === String(batch.id))),
  );

  const submit = (event) => {
    event.preventDefault();
    onPromote(form);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-900/40 p-4">
      <form
        onSubmit={submit}
        className="w-full max-w-2xl rounded-md bg-white p-5 shadow-xl"
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">
              {selectedStudents.length > 1
                ? `Promote ${selectedStudents.length} Students`
                : "Promote Student"}
            </h2>
            <p className="mt-1 text-sm text-gray-500">
              {selectedStudents.length > 1
                ? "Choose one enrollment per student. Other batches continue unchanged."
                : selectedStudents[0]?.name || "Select the target batch."}
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-gray-500">
            <XCircle size={20} />
          </button>
        </div>

        {error ? (
          <ToastMessage message={error} type="error" />
        ) : null}

        <div className="grid gap-4 md:grid-cols-2">
          {selectedStudents.map((student) => <Field key={student.id} label={`Current batch - ${student.name}`}>
            <select required className={inputClass()} value={form.source_enrollments[student.id] || ""} onChange={(event) => setForm({ ...form, source_enrollments: { ...form.source_enrollments, [student.id]: event.target.value } })}>
              <option value="">Select the enrollment to promote</option>
              {(student.current_enrollments || []).map((enrollment) => <option key={enrollment.id} value={enrollment.id}>{formatBatchLabel(enrollment)}</option>)}
            </select>
          </Field>)}

          <Field label="New Batch">
            <select
              required
              value={form.new_batch}
              onChange={(event) =>
                setForm({ ...form, new_batch: event.target.value })
              }
              className={inputClass()}
            >
              <option value="">Select batch</option>
              {availableBatches.map((batch) => (
                <option key={batch.id} value={batch.id}>
                  {formatBatchLabel(batch)}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Promotion Date">
            <CalendarDatePicker
              required
              module="students"
              value={form.promotion_date}
              onChange={(value) => setForm({ ...form, promotion_date: value })}
              className={inputClass()}
            />
          </Field>

          <div className="md:col-span-2">
            <Field label="Remarks">
              <textarea
                value={form.remarks}
                onChange={(event) =>
                  setForm({ ...form, remarks: event.target.value })
                }
                rows={3}
                className={inputClass()}
              />
            </Field>
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-gray-200 px-4 py-2 text-sm font-semibold text-gray-700"
          >
            Cancel
          </button>
          <button
            disabled={promoting}
            className="inline-flex items-center gap-2 rounded-md bg-cyan-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
          >
            <ArrowUpCircle size={16} />
            {promoting ? "Promoting..." : "Promote"}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function StudentManagementPage() {
  const [students, setStudents] = useState([]);
  const [batches, setBatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [, setMessage] = useToastState();
  const [editing, setEditing] = useState(null);
  const [enrolling, setEnrolling] = useState(null);
  const [promotingStudents, setPromotingStudents] = useState([]);
  const [promoting, setPromoting] = useState(false);
  const [promotionError, setPromotionError] = useState("");
  const [filters, setFilters] = useState(defaultFilters);
  const [detail, setDetail] = useState(emptyDetail);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState("");
  const detailsRequest = useRef(0);
  const { notify } = useToast();

  const fetchStudents = useCallback(
    async (activeFilters = filters) => {
      setLoading(true);
      setError("");
      try {
        const [studentsRes, batchesRes] = await Promise.all([
          instance.get("/students/", { params: filterParams(activeFilters) }),
          instance.get("/classes/", { params: { summary: 1 } }).catch(() => ({ data: [] })),
        ]);
        setStudents(normalizeList(studentsRes.data));
        setBatches(normalizeList(batchesRes.data));
      } catch (err) {
        setError(
          err.response?.data?.detail ||
            err.message ||
            "Could not load students.",
        );
      } finally {
        setLoading(false);
      }
    },
    [filters],
  );

  useEffect(() => {
    fetchStudents(filters);
  }, [fetchStudents, filters]);

  const lifecycle = async (student, action) => {
    if (
      action === "deactivate" &&
      !window.confirm(`Are you sure you want to deactivate ${student.name}?`)
    ) {
      return;
    }

    setMessage("");
    const endpointAction = action === "activate" ? "restore" : action;
    try {
      await instance.post(`/students/${student.id}/${endpointAction}/`);
      setMessage(`Student ${action} complete.`);
      await fetchStudents();
    } catch (err) {
      notify(formatApiError(err, "Could not update student status."), "error");
    }
  };

  const openPromotion = (rows) => {
    setPromotionError("");
    setMessage("");
    setPromotingStudents(Array.isArray(rows) ? rows : [rows]);
  };

  const handlePromote = async (form) => {
    setPromotionError("");
    setMessage("");
    if (!form.new_batch) {
      setPromotionError("Select the new batch.");
      return;
    }
    if (!promotingStudents.length) {
      setPromotionError("Select at least one student to promote.");
      return;
    }

    if (promotingStudents.some((student) => !form.source_enrollments[student.id])) {
      setPromotionError("Select the current batch enrollment for each student."); return;
    }
    setPromoting(true);
    const failed = [];
    let promotedCount = 0;

    for (const student of promotingStudents) {
      try {
        await instance.post("/promotions/", {
          student: Number(student.id),
          source_enrollment: Number(form.source_enrollments[student.id]),
          new_batch: Number(form.new_batch),
          promotion_date: form.promotion_date,
          remarks: form.remarks,
        });
        promotedCount += 1;
      } catch (reason) {
        failed.push({ reason, student });
      }
    }

    setPromoting(false);

    if (failed.length) {
      setPromotionError(
        failed
          .map(({ reason, student }) => {
            return `${student.name}: ${formatApiError(reason, "Could not promote student.")}`;
          })
          .join(" "),
      );
      if (failed.length === promotingStudents.length) return;
    }

    setMessage(
      `${promotedCount} student${promotedCount === 1 ? "" : "s"} promoted successfully.`,
    );
    setPromotingStudents(failed.map(({ student }) => student));
    await fetchStudents();
  };

  const openDetails = async (student) => {
    const request = ++detailsRequest.current;
    setDetailsOpen(true);
    setDetailsLoading(true);
    setDetailsError("");
    setDetail({ ...emptyDetail, student });
    try {
      const [
        studentRes,
        invoicesRes,
        paymentsRes,
        ledgerRes,
        resultsRes,
        submissionsRes,
        promotionsRes,
      ] = await Promise.all([
        instance.get(`/students/${student.id}/`),
        instance.get("/v1/invoices/", { params: { student: student.id } }),
        instance.get("/v1/payments/"),
        instance.get("/v1/student-ledger/", {
          params: { student: student.id },
        }),
        instance.get("/v1/assessment-results/", {
          params: { student: student.id },
        }),
        instance.get("/submissions/"),
        instance
          .get("/promotions/", { params: { student: student.id } })
          .catch(() => ({ data: [] })),
      ]);
      const invoices = Array.isArray(invoicesRes.data)
        ? invoicesRes.data
        : invoicesRes.data?.results || [];
      const payments = (
        Array.isArray(paymentsRes.data)
          ? paymentsRes.data
          : paymentsRes.data?.results || []
      ).filter(
        (row) =>
          Number(row.student) === Number(student.id) ||
          invoices.some(
            (invoice) => Number(invoice.id) === Number(row.invoice),
          ),
      );
      if (request !== detailsRequest.current) return;
      setDetail({
        student: studentRes.data,
        invoices,
        payments,
        ledger: Array.isArray(ledgerRes.data)
          ? ledgerRes.data
          : ledgerRes.data?.results || [],
        assessmentResults: Array.isArray(resultsRes.data)
          ? resultsRes.data
          : resultsRes.data?.results || [],
        submissions: (Array.isArray(submissionsRes.data)
          ? submissionsRes.data
          : submissionsRes.data?.results || []
        ).filter((row) => Number(row.student) === Number(student.id)),
        promotions: Array.isArray(promotionsRes.data)
          ? promotionsRes.data
          : promotionsRes.data?.results || [],
      });
    } catch (err) {
      if (request !== detailsRequest.current) return;
      setDetailsError(formatApiError(err, "Could not load full student details."));
    } finally {
      if (request === detailsRequest.current) setDetailsLoading(false);
    }
  };

  const courses = useMemo(() => {
    const courseMap = new Map();
    batches.forEach((batch) => {
      if (batch.course && batch.course_name) {
        courseMap.set(String(batch.course), batch.course_name);
      }
    });
    students.forEach((student) => {
      (student.current_enrollments || []).forEach((enrollment) => {
        if (enrollment.course && enrollment.course_name) courseMap.set(String(enrollment.course), enrollment.course_name);
      });
    });
    return [...courseMap.entries()].map(([id, name]) => ({ id, name }));
  }, [batches, students]);

  const updateFilter = (key, value) => {
    setFilters((current) => ({ ...current, [key]: value }));
  };

  const columns = useMemo(
    () => [
      {
        key: "student_number_display",
        label: "Student No",
        render: (row) =>
          row.student_number_display || row.student_number || "-",
      },
      { key: "name", label: "Name" },
      { key: "f_name", label: "Guardian" },
      { key: "parent_mobile_number", label: "Parent Mobile" },
      {
        key: "current_class",
        label: "Current Batches",
        render: (row) => formatStudentBatches(row),
      },
      {
        key: "current_course",
        label: "Course",
        render: (row) => [...new Set((row.current_enrollments || []).map((enrollment) => enrollment.course_name).filter(Boolean))].join("; ") || "-",
      },
      {
        key: "is_active",
        label: "Status",
        render: (row) => (row.is_active ? "Active" : "Inactive"),
      },
      {
        key: "billing_paid",
        label: "Paid",
        render: (row) => money(row.billing_paid),
      },
      {
        key: "billing_outstanding",
        label: "Remaining",
        render: (row) => money(row.billing_outstanding),
      },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Students"
        description="Manage student identities, lifecycle status, enrollments, academics, and billing history."
      />

      <div className="flex flex-wrap gap-2">
        <Link
          to="../addmission"
          className="inline-flex items-center gap-2 rounded-md bg-cyan-700 px-3 py-2 text-sm font-semibold text-white"
        >
          <UserPlus size={16} /> New Admission
        </Link>
        <button
          onClick={fetchStudents}
          className="inline-flex items-center gap-2 rounded-md border border-gray-200 bg-white px-3 py-2 text-sm font-semibold text-gray-700"
        >
          <RefreshCcw size={16} /> Refresh
        </button>
      </div>

      <section className="rounded-md bg-white p-4 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-gray-900">
              <Filter size={16} /> Advanced Filters
            </h3>
            <p className="text-xs text-gray-500">
              Filters are applied by the backend. {students.length} students
              loaded.
            </p>
          </div>
          <button
            onClick={() => setFilters(defaultFilters)}
            className="inline-flex items-center gap-2 rounded-md border border-gray-200 px-3 py-2 text-sm font-medium text-gray-700"
          >
            <RotateCcw size={16} /> Reset
          </button>
        </div>

        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <Field label="Batch">
            <select
              value={filters.batch}
              onChange={(event) => updateFilter("batch", event.target.value)}
              className={inputClass()}
            >
              <option value="">All batches</option>
              {batches.map((batch) => (
                <option key={batch.id} value={batch.id}>
                  {formatBatchLabel(batch)}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Course">
            <select
              value={filters.course}
              onChange={(event) => updateFilter("course", event.target.value)}
              className={inputClass()}
            >
              <option value="">All courses</option>
              {courses.map((course) => (
                <option key={course.id} value={course.id}>
                  {course.name}
                </option>
              ))}
            </select>
          </Field>

          <Field label="Student Status">
            <select
              value={filters.status}
              onChange={(event) => updateFilter("status", event.target.value)}
              className={inputClass()}
            >
              <option value="all">Active and inactive</option>
              <option value="active">Active only</option>
              <option value="inactive">Inactive only</option>
            </select>
          </Field>

          <Field label="Archive Status">
            <select
              value={filters.archived}
              onChange={(event) => updateFilter("archived", event.target.value)}
              className={inputClass()}
            >
              <option value="all">All records</option>
              <option value="active">Not archived</option>
              <option value="archived">Archived only</option>
            </select>
          </Field>

          <Field label="Enrollment From">
            <CalendarDatePicker
              module="students"
              value={filters.enrollment_start}
              onChange={(value) => updateFilter("enrollment_start", value)}
              className={inputClass()}
            />
          </Field>

          <Field label="Enrollment To">
            <CalendarDatePicker
              module="students"
              value={filters.enrollment_end}
              onChange={(value) => updateFilter("enrollment_end", value)}
              className={inputClass()}
            />
          </Field>

          <Field label="Payment Status">
            <select
              value={filters.payment_status}
              onChange={(event) =>
                updateFilter("payment_status", event.target.value)
              }
              className={inputClass()}
            >
              <option value="all">Any payment status</option>
              <option value="paid">Fully paid</option>
              <option value="partial">Partially paid</option>
              <option value="unpaid">Unpaid invoices</option>
              <option value="no_invoice">No invoices</option>
            </select>
          </Field>

          <Field label="Remaining Fee">
            <select
              value={filters.remaining_fee}
              onChange={(event) =>
                updateFilter("remaining_fee", event.target.value)
              }
              className={inputClass()}
            >
              <option value="all">Any balance</option>
              <option value="has_remaining">Has remaining fee</option>
              <option value="no_remaining">No remaining fee</option>
            </select>
          </Field>

          <Field label="Minimum Outstanding">
            <input
              type="number"
              min="0"
              value={filters.min_outstanding}
              onChange={(event) =>
                updateFilter("min_outstanding", event.target.value)
              }
              className={inputClass()}
              placeholder="0.00"
            />
          </Field>

          <Field label="Maximum Outstanding">
            <input
              type="number"
              min="0"
              value={filters.max_outstanding}
              onChange={(event) =>
                updateFilter("max_outstanding", event.target.value)
              }
              className={inputClass()}
              placeholder="0.00"
            />
          </Field>
        </div>
      </section>



      <DataTable
        title="All Students"
        rows={students}
        columns={columns}
        loading={loading}
        error={error}
        pageSize={15}
        bulkActions={[
          {
            label: "Promote",
            onClick: (rows) => openPromotion(rows),
          },
        ]}
        actions={(row) => [
          { label: "Details", onClick: () => openDetails(row), icon: Eye },
          { label: "Manage batches", onClick: () => setEnrolling(row), icon: BookOpen },
          { label: "Edit", onClick: () => setEditing(row), icon: Pencil },
          {
            label: "Promote",
            onClick: () => openPromotion(row),
            icon: ArrowUpCircle,
          },
          {
            label: row.is_active ? "Deactivate" : "Activate",
            onClick: () =>
              lifecycle(row, row.is_active ? "deactivate" : "activate"),
          },
        ]}
        calendarModule="students"
      />

      {enrolling && <BatchEnrollmentModal key={enrolling.id} student={enrolling} batches={batches} onClose={() => setEnrolling(null)} onSaved={async () => { setMessage("Batch enrollments updated."); await fetchStudents(); }} />}
      {editing ? (
        <EditStudentModal
          student={editing}
          onClose={() => setEditing(null)}
          onSaved={async () => { setMessage("Student updated successfully."); await fetchStudents(); }}
        />
      ) : null}
      {promotingStudents.length ? (
        <PromoteStudentModal
          students={promotingStudents}
          batches={batches}
          onClose={() => setPromotingStudents([])}
          onPromote={handlePromote}
          promoting={promoting}
          error={promotionError}
        />
      ) : null}
      {detailsOpen ? (
        <StudentDetailsDrawer
          detail={detail}
          loading={detailsLoading}
          error={detailsError}
          key={detail.student?.id}
          onRetry={() => openDetails(detail.student)}
          onManageBatches={() => { detailsRequest.current += 1; setDetailsOpen(false); setEnrolling(detail.student); }}
          onClose={() => { detailsRequest.current += 1; setDetailsOpen(false); }}
        />
      ) : null}
    </div>
  );
}
