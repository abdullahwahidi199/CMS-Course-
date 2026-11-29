import { useContext, useId, useMemo, useRef, useState } from "react";
import { Building2, CalendarClock, Clock3, Columns3, List, MapPin, RefreshCw, SlidersHorizontal, UserRound, X } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { AuthContext } from "../AuthProvider";
import PageHeader from "./shared/PageHeader";
import { formatBatchLabel } from "../utils/batchLabel";
import { AcademicLoading, AcademicPagination, AcademicSearch, AcademicState } from "./academic/AcademicUi";
import { useAcademicList } from "./academic/useAcademicList";
import { batchSearchText, compareBatchTimes, durationLabel, isActiveBatch, matchesQuery, roomForBatch, teachersForBatch, timeMinutes, timeRange } from "./academic/academicUtils";
import "./academic/academic-workspace.css";

const pageSize = 20;

function BatchIdentity({ batch, canView }) {
  const title = batch.name || batch.batch_name || "Unnamed batch";
  const course = batch.course_name || batch.subjects;
  return <div className="academic-batch-identity">{canView && batch.id != null ? <Link className="academic-batch-title" to={`/admin/dashboard/classes/${batch.id}`} aria-label={`View ${formatBatchLabel(batch)}`}>{title}</Link> : <span className="academic-batch-title">{title}</span>}{course && course !== title && <small>{course}</small>}{!isActiveBatch(batch) && <span className="academic-status">{batch.is_archived ? "Archived" : "Inactive"}</span>}</div>;
}

function ScheduleRow({ batch, canView, canManageRooms, showRoom = true }) {
  const room = roomForBatch(batch);
  const teachers = teachersForBatch(batch).map((teacher) => teacher.name).join(", ");
  return <li className="academic-schedule-row">
    <div className="academic-schedule-time"><Clock3 size={14} aria-hidden="true" /><div><strong>{timeRange(batch)}</strong><small>{durationLabel(batch) || "Set times in batch details"}</small></div></div>
    <div className="academic-schedule-body"><BatchIdentity batch={batch} canView={canView} /><div className="academic-schedule-meta">{showRoom && <span><MapPin size={12} aria-hidden="true" />{canManageRooms && room.key !== "unassigned" ? <Link to="/admin/dashboard/rooms">{room.name}</Link> : room.name}</span>}<span><UserRound size={12} aria-hidden="true" />{teachers || "No teacher assigned"}</span></div></div>

  </li>;
}

export default function Timetable() {
  const { can } = useContext(AuthContext);
  const { items: classes, loading, error, reload } = useAcademicList("/classes/");
  const [searchParams, setSearchParams] = useSearchParams();
  const roomFilter = searchParams.get("room") || "";
  const [query, setQuery] = useState("");
  const [teacherFilter, setTeacherFilter] = useState("");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [sort, setSort] = useState("time");
  const [view, setView] = useState("list");
  const [page, setPage] = useState(1);
  const [filtersOpen, setFiltersOpen] = useState(() => Boolean(searchParams.get("room")));
  const searchInput = useRef(null);
  const headingId = useId();
  const filtersId = useId();
  const canView = can("batches.view");
  const canManageRooms = can("batches.manage");
  const roomOptions = useMemo(() => {
    const options = new Map();
    for (const batch of classes) {
      const room = roomForBatch(batch);
      if (room.key !== "unassigned") options.set(room.key, room);
    }
    if (roomFilter && roomFilter !== "unassigned" && !options.has(roomFilter)) options.set(roomFilter, { key: roomFilter, name: searchParams.get("room_name") || "Selected room" });
    return [...options.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }, [classes, roomFilter, searchParams]);
  const teacherOptions = useMemo(() => [...new Map(classes.flatMap(teachersForBatch).map((teacher) => [teacher.key, teacher])).values()].sort((a, b) => a.name.localeCompare(b.name)), [classes]);
  const baseRows = useMemo(() => includeInactive ? classes : classes.filter(isActiveBatch), [classes, includeInactive]);
  const filtered = useMemo(() => baseRows.filter((batch) => {
    const teachers = teachersForBatch(batch);
    return (!roomFilter || roomForBatch(batch).key === roomFilter) && (!teacherFilter || (teacherFilter === "unassigned" ? !teachers.length : teachers.some((teacher) => teacher.key === teacherFilter))) && matchesQuery(batchSearchText(batch), query);
  }).sort(sort === "name" ? (a, b) => formatBatchLabel(a).localeCompare(formatBatchLabel(b), undefined, { numeric: true }) : compareBatchTimes), [baseRows, roomFilter, teacherFilter, query, sort]);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pages);
  const visible = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const grouped = useMemo(() => {
    const groups = new Map();
    for (const batch of filtered) {
      const room = roomForBatch(batch);
      if (!groups.has(room.key)) groups.set(room.key, { ...room, batches: [] });
      groups.get(room.key).batches.push(batch);
    }
    return [...groups.values()].sort((a, b) => (a.key === "unassigned") - (b.key === "unassigned") || a.name.localeCompare(b.name, undefined, { numeric: true }));
  }, [filtered]);
  const assignedRoomCount = new Set(baseRows.map((batch) => roomForBatch(batch).key).filter((key) => key !== "unassigned")).size;
  const missingTimes = baseRows.filter((batch) => timeMinutes(batch.start_time) === null || timeMinutes(batch.end_time) === null).length;
  const hasFilters = Boolean(query || roomFilter || teacherFilter || includeInactive);

  const setRoomFilter = (value) => {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value) {
        next.set("room", value);
        const option = roomOptions.find((room) => room.key === value);
        if (option) next.set("room_name", option.name); else next.delete("room_name");
      } else { next.delete("room"); next.delete("room_name"); }
      return next;
    }, { replace: true });
    setPage(1);
  };
  const clearFilters = () => { setQuery(""); setTeacherFilter(""); setIncludeInactive(false); setRoomFilter(""); setPage(1); searchInput.current?.focus(); };

  return <div className="academic-workspace">
    <PageHeader title="Timetable" />
    <section className="academic-surface" aria-labelledby={headingId}>
      <header className="academic-panel-heading"><div className="academic-panel-title"><span className="academic-heading-icon"><CalendarClock size={18} aria-hidden="true" /></span><div><h2 id={headingId}>Class timetable</h2><p>{loading ? "Loading class schedules..." : <>{baseRows.length} {includeInactive ? "batches" : "active batches"}<span>&middot;</span>{assignedRoomCount} assigned rooms{missingTimes > 0 && <><span>&middot;</span>{missingTimes} with times to set</>}</>}</p></div></div><div className="academic-panel-actions">{canManageRooms && <Link className="academic-button" to="/admin/dashboard/rooms"><Building2 size={14} />Rooms</Link>}<button type="button" className="academic-icon-button" aria-label="Refresh timetable" disabled={loading} onClick={reload}><RefreshCw size={15} className={loading ? "academic-spin" : ""} /></button></div></header>
      <div className="academic-timetable-tools">
        <div className="academic-filter-search"><AcademicSearch inputRef={searchInput} label="Search batches, courses or teachers" value={query} onChange={(value) => { setQuery(value); setPage(1); }} /><button type="button" className="academic-button academic-mobile-filters" aria-expanded={filtersOpen} aria-controls={filtersId} onClick={() => setFiltersOpen((value) => !value)}><SlidersHorizontal size={15} />Filters</button></div>
        <div id={filtersId} className={`academic-advanced-filters ${filtersOpen ? "is-open" : ""}`}>
          <select className="academic-select" aria-label="Filter by room" value={roomFilter} onChange={(event) => setRoomFilter(event.target.value)}><option value="">All rooms</option><option value="unassigned">Unassigned room</option>{roomOptions.map((room) => <option key={room.key} value={room.key}>{room.name}</option>)}</select>
          <select className="academic-select" aria-label="Filter by teacher" value={teacherFilter} onChange={(event) => { setTeacherFilter(event.target.value); setPage(1); }}><option value="">All teachers</option><option value="unassigned">No teacher assigned</option>{teacherOptions.map((teacher) => <option key={teacher.key} value={teacher.key}>{teacher.name}</option>)}</select>
          <select className="academic-select" aria-label="Sort timetable" value={sort} onChange={(event) => { setSort(event.target.value); setPage(1); }}><option value="time">Sort by start time</option><option value="name">Sort by batch name</option></select>
          <label className="academic-checkbox"><input type="checkbox" checked={includeInactive} onChange={(event) => { setIncludeInactive(event.target.checked); setPage(1); }} />Include inactive</label>
        </div>
      </div>
      <div className="academic-list-bar"><div className="academic-view-switch" role="group" aria-label="Timetable view"><button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}><List size={14} />List</button><button type="button" aria-pressed={view === "rooms"} onClick={() => setView("rooms")}><Columns3 size={14} />By room</button></div><div className="academic-filter-summary"><span role="status">{loading ? "Loading..." : `${filtered.length} of ${baseRows.length} batches`}</span>{hasFilters && <button type="button" className="academic-text-button" onClick={clearFilters}>Clear filters<X size={12} /></button>}</div></div>
      {loading ? <AcademicLoading label="Loading timetable" /> : error ? <AcademicState title="Could not load the timetable" description={error} onRetry={reload} error /> : !filtered.length ? <div><AcademicState icon={CalendarClock} title={hasFilters ? "No matching batches" : classes.length ? "No active batches" : "No timetable yet"} description={hasFilters ? "Try another room, teacher or search term." : classes.length ? "Include inactive batches to review their class times." : "Teaching times appear here when batches are set up."} /><div className="academic-empty-actions">{hasFilters ? <button type="button" className="academic-button" onClick={clearFilters}>Clear filters</button> : classes.length ? <button type="button" className="academic-button" onClick={() => setIncludeInactive(true)}>Include inactive</button> : canView ? <Link className="academic-button" to="/admin/dashboard/classes">View batches</Link> : null}</div></div> : view === "rooms" ? <div className="academic-schedule-groups">
        {grouped.map((room) => <section className="academic-schedule-group" key={room.key} aria-label={`Schedule for ${room.name}`}><header><h3><Building2 size={15} aria-hidden="true" />{room.name}</h3><span>{room.batches.length} {room.batches.length === 1 ? "batch" : "batches"}</span></header><ul>{room.batches.map((batch) => <ScheduleRow key={batch.id} batch={batch} canView={canView} canManageRooms={canManageRooms} showRoom={false} />)}</ul></section>)}
      </div> : <>
        <div className="academic-timetable-table"><table aria-label="Class timetable"><thead><tr><th>Batch / course</th><th>Class time</th><th>Room</th><th>Teachers</th></tr></thead><tbody>{visible.map((batch) => {
          const room = roomForBatch(batch);
          const teachers = teachersForBatch(batch).map((teacher) => teacher.name).join(", ");
          return <tr key={batch.id}><td><BatchIdentity batch={batch} canView={canView} /></td><td><span className="academic-time"><Clock3 size={13} aria-hidden="true" />{timeRange(batch)}</span><small className="academic-time-duration">{durationLabel(batch)}</small></td><td>{canManageRooms && room.key !== "unassigned" ? <Link className="academic-room-link" to="/admin/dashboard/rooms">{room.name}</Link> : <span className={room.key === "unassigned" ? "academic-muted" : ""}>{room.name}</span>}</td><td><span className={teachers ? "academic-teacher-names" : "academic-muted"}>{teachers || "No teacher assigned"}</span></td></tr>;
        })}</tbody></table></div>
        <ul className="academic-timetable-agenda">{visible.map((batch) => <ScheduleRow key={batch.id} batch={batch} canView={canView} canManageRooms={canManageRooms} />)}</ul>
        <AcademicPagination page={currentPage} pages={pages} count={filtered.length} pageSize={pageSize} onPageChange={setPage} />
      </>}
    </section>
  </div>;
}
