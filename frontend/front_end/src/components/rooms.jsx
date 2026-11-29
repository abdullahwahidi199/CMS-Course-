import { useToastState } from "../hooks/useToast.js";
import { useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { Building2, CalendarClock, ChevronDown, Clock3, LoaderCircle, Pencil, RefreshCw, Search, Trash2, X } from "lucide-react";
import { Link } from "react-router-dom";
import instance from "../api/axiosInstance";
import { AuthContext } from "../AuthProvider";
import PageHeader from "./shared/PageHeader";
import CreateFormSection from "./shared/CreateFormSection";
import { formatBatchLabel } from "../utils/batchLabel";
import { AcademicLoading, AcademicPagination, AcademicSearch, AcademicState } from "./academic/AcademicUi";
import { academicError, useAcademicList } from "./academic/useAcademicList";
import { matchesQuery, roomBatches, roomTimetablePath, timeRange } from "./academic/academicUtils";
import "./academic/academic-workspace.css";

const pageSize = 10;

function RoomDeleteDialog({ room, busy, error, onClose, onDelete }) {
  const dialog = useRef(null);
  const cancelButton = useRef(null);
  const headingId = useId();
  const descriptionId = useId();
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    cancelButton.current?.focus();
    return () => element.close();
  }, []);
  useEffect(() => {
    if (!busy) return;
    const preventBusyEscape = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    document.addEventListener("keydown", preventBusyEscape, true);
    return () => document.removeEventListener("keydown", preventBusyEscape, true);
  }, [busy]);
  const count = roomBatches(room).length;
  return <dialog ref={dialog} className="academic-dialog" aria-labelledby={headingId} aria-describedby={descriptionId} onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }} onClick={(event) => {
    if (event.target !== dialog.current || busy) return;
    const bounds = dialog.current.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
  }}>
    <div className="academic-dialog-heading"><span className="academic-danger-icon"><Trash2 size={20} /></span><div><h2 id={headingId}>Delete room?</h2><p>{room.name}</p></div><button type="button" className="academic-icon-button" aria-label="Close delete confirmation" disabled={busy} onClick={onClose}><X size={17} /></button></div>
    <p id={descriptionId} className="academic-dialog-description">{count ? `This room has ${count} assigned ${count === 1 ? "batch" : "batches"}. Deleting it will leave those batches without a room.` : "This room has no assigned batches. You can add it again later if needed."}</p>
    {error && <p className="academic-message is-error" role="alert">{error}</p>}
    <div className="academic-form-actions"><button type="button" className="academic-button" disabled={busy} onClick={onClose} ref={cancelButton}>Cancel</button><button type="button" className="academic-button is-danger" disabled={busy} onClick={onDelete}>{busy && <LoaderCircle size={14} className="academic-spin" />}Delete room</button></div>
  </dialog>;
}

export default function Rooms() {
  const { can } = useContext(AuthContext);
  const { items: rooms, setItems, loading, error, reload } = useAcademicList("/rooms/");
  const [query, setQuery] = useState("");
  const [assignment, setAssignment] = useState("all");
  const [page, setPage] = useState(1);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [name, setName] = useState("");
  const [formError, setFormError] = useState("");
  const [, setMessage] = useToastState();
  const [busy, setBusy] = useState("");
  const [deleting, setDeleting] = useState(null);
  const [deleteError, setDeleteError] = useState("");
  const [expanded, setExpanded] = useState(new Set());
  const locked = useRef(false);
  const nameInput = useRef(null);
  const searchInput = useRef(null);
  const headingId = useId();
  const canCreate = can("batches.create");
  const canUpdate = can("batches.update");
  const canDelete = can("batches.delete");
  const canViewBatches = can("batches.view");
  const filtered = useMemo(() => rooms.filter((room) => {
    const batches = roomBatches(room);
    return (assignment === "all" || (assignment === "assigned" ? batches.length > 0 : !batches.length)) && matchesQuery([room.name, ...batches.map((batch) => formatBatchLabel(batch))].join(" "), query);
  }).sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true })), [rooms, assignment, query]);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pages);
  const visible = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const assignedCount = rooms.reduce((total, room) => total + roomBatches(room).length, 0);
  const unassignedCount = rooms.filter((room) => !roomBatches(room).length).length;

  const closeForm = () => {
    if (locked.current) return;
    setFormOpen(false); setEditing(null); setName(""); setFormError("");
  };
  const editRoom = (room) => {
    if (locked.current || !canUpdate) return;
    setEditing(room); setName(room.name); setFormError(""); setMessage(""); setFormOpen(true);
    requestAnimationFrame(() => { nameInput.current?.focus(); nameInput.current?.select(); });
  };
  const saveRoom = async (event) => {
    event.preventDefault();
    if (locked.current || !(editing ? canUpdate : canCreate)) return;
    const trimmed = name.trim();
    if (!trimmed) { setFormError("Enter a room name."); nameInput.current?.focus(); return; }
    locked.current = true; setBusy("save"); setFormError(""); setMessage("");
    try {
      if (editing) {
        const response = await instance.patch(`/rooms/${editing.id}/`, { name: trimmed });
        setItems((previous) => previous.map((room) => room.id === editing.id ? { ...room, ...response.data, name: response.data?.name || trimmed } : room));
        setMessage(`Room renamed to \u201c${trimmed}\u201d.`);
      } else {
        await instance.post("/rooms/", { name: trimmed });
        setMessage(`Room \u201c${trimmed}\u201d added.`);
      }
      setFormOpen(false); setEditing(null); setName("");
      if (!editing) await reload();
    } catch (failure) {
      setFormError(academicError(failure, "Unable to save this room. Please try again."));
    } finally { locked.current = false; setBusy(""); }
  };
  const deleteRoom = async () => {
    if (locked.current || !canDelete || !deleting) return;
    locked.current = true; setBusy("delete"); setDeleteError("");
    try {
      await instance.delete(`/rooms/${deleting.id}/`);
      setItems((previous) => previous.filter((room) => room.id !== deleting.id));
      setMessage(`Room \u201c${deleting.name}\u201d deleted.`);
      if (editing?.id === deleting.id) { setFormOpen(false); setEditing(null); setName(""); }
      setDeleting(null);
      requestAnimationFrame(() => searchInput.current?.focus());
    } catch (failure) { setDeleteError(academicError(failure, "Unable to delete this room. Please try again.")); }
    finally { locked.current = false; setBusy(""); }
  };
  const clearFilters = () => { setQuery(""); setAssignment("all"); setPage(1); searchInput.current?.focus(); };

  return <div className="academic-workspace">
    <PageHeader title="Rooms" />
    {(canCreate || (editing && canUpdate)) && <CreateFormSection label={editing ? "Edit room" : "Add room"} open={formOpen} busy={Boolean(busy)} onOpenChange={(open) => { if (!open) closeForm(); else { setFormOpen(true); setMessage(""); } }} className="academic-create-section">
      <form className="academic-room-form" onSubmit={saveRoom}>
        <div className="academic-form-heading"><span className="academic-heading-icon"><Building2 size={18} /></span><div><h2>{editing ? "Rename room" : "Add a room"}</h2><p>Use a short, recognizable name for this teaching space.</p></div></div>
        <label className="academic-field">Room name<input ref={nameInput} name="name" maxLength={100} required autoComplete="off" value={name} disabled={Boolean(busy)} placeholder="e.g. Room A or Computer Lab" onChange={(event) => setName(event.target.value)} /></label>
        {formError && <p className="academic-message is-error" role="alert">{formError}</p>}
        <div className="academic-form-actions"><button type="button" className="academic-button" disabled={Boolean(busy)} onClick={closeForm}>Cancel</button><button type="submit" className="academic-button is-primary" disabled={Boolean(busy)}>{busy === "save" && <LoaderCircle size={14} className="academic-spin" />}{editing ? "Save changes" : "Add room"}</button></div>
      </form>
    </CreateFormSection>}

    <section className="academic-surface" aria-labelledby={headingId}>
      <header className="academic-panel-heading"><div className="academic-panel-title"><span className="academic-heading-icon"><Building2 size={18} aria-hidden="true" /></span><div><h2 id={headingId}>Room directory</h2><p>{loading ? "Loading rooms..." : <>{rooms.length} rooms<span>&middot;</span>{assignedCount} assigned batches<span>&middot;</span>{unassignedCount} unassigned</>}</p></div></div><div className="academic-panel-actions">{canViewBatches && <Link className="academic-button" to="/admin/dashboard/school/timetable"><CalendarClock size={14} />Timetable</Link>}<button type="button" className="academic-icon-button" aria-label="Refresh rooms" disabled={loading || Boolean(busy)} onClick={() => { if (!locked.current) reload(); }}><RefreshCw size={15} className={loading ? "academic-spin" : ""} /></button></div></header>
      <div className="academic-room-tools"><AcademicSearch inputRef={searchInput} value={query} onChange={(value) => { setQuery(value); setPage(1); }} label="Search rooms or batches" /><select className="academic-select" aria-label="Filter room assignments" value={assignment} onChange={(event) => { setAssignment(event.target.value); setPage(1); }}><option value="all">All rooms</option><option value="assigned">With batches</option><option value="unassigned">Unassigned rooms</option></select></div>
      {loading ? <AcademicLoading label="Loading rooms" /> : error ? <AcademicState title="Could not load rooms" description={error} onRetry={reload} error /> : !filtered.length ? <div><AcademicState icon={rooms.length ? Search : Building2} title={rooms.length ? "No matching rooms" : "No rooms yet"} description={rooms.length ? "Try another room name, batch or assignment filter." : "Add your teaching spaces, then assign rooms from batch details."} />{(query || assignment !== "all") && <div className="academic-empty-actions"><button type="button" className="academic-button" onClick={clearFilters}>Clear filters</button></div>}</div> : <>
        <div className="academic-directory-labels" aria-hidden="true"><span>Room</span><span>Assigned batches &amp; times</span><span>Actions</span></div>
        <ul className="academic-room-list">
          {visible.map((room) => {
            const batches = roomBatches(room);
            const isExpanded = expanded.has(room.id);
            const assignments = isExpanded ? batches : batches.slice(0, 2);
            return <li className="academic-room-row" key={room.id}>
              <div className="academic-room-identity"><span className="academic-room-icon"><Building2 size={17} aria-hidden="true" /></span><div><h3>{room.name}</h3><p>{batches.length ? `${batches.length} ${batches.length === 1 ? "batch" : "batches"} assigned` : "No batches assigned"}</p></div></div>
              <div className="academic-room-assignments" id={`room-assignments-${room.id}`}>
                {assignments.length ? assignments.map((batch) => <div className="academic-room-batch" key={batch.id}>{canViewBatches ? <Link className="academic-batch-title" to={`/admin/dashboard/classes/${batch.id}`}>{formatBatchLabel(batch)}</Link> : <span className="academic-batch-title">{formatBatchLabel(batch)}</span>}<span className="academic-time"><Clock3 size={12} aria-hidden="true" />{timeRange(batch)}</span></div>) : <span className="academic-muted">Assign this room from a batch to see its schedule here.</span>}
                {batches.length > 2 && <button type="button" className="academic-text-button" aria-expanded={isExpanded} aria-controls={`room-assignments-${room.id}`} onClick={() => setExpanded((current) => { const next = new Set(current); if (next.has(room.id)) next.delete(room.id); else next.add(room.id); return next; })}>{isExpanded ? "Show fewer" : `Show ${batches.length - 2} more`}<ChevronDown size={12} /></button>}
              </div>
              <div className="academic-room-actions">{canViewBatches && <Link to={roomTimetablePath(room)} className="academic-icon-button" aria-label={`View timetable for ${room.name}`} title="View timetable"><CalendarClock size={15} /></Link>}{canUpdate && <button type="button" className="academic-icon-button" aria-label={`Rename ${room.name}`} disabled={Boolean(busy)} onClick={() => editRoom(room)} title="Rename room"><Pencil size={14} /></button>}{canDelete && <button type="button" className="academic-icon-button is-danger-text" aria-label={`Delete ${room.name}`} disabled={Boolean(busy)} onClick={() => { setDeleteError(""); setDeleting(room); }} title="Delete room"><Trash2 size={14} /></button>}</div>
            </li>;
          })}
        </ul>
        <AcademicPagination page={currentPage} pages={pages} count={filtered.length} pageSize={pageSize} onPageChange={setPage} />
      </>}
    </section>
    {deleting && <RoomDeleteDialog room={deleting} busy={busy === "delete"} error={deleteError} onClose={() => { if (!locked.current) setDeleting(null); }} onDelete={deleteRoom} />}
  </div>;
}
