import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, CircleAlert, KeyRound, Mail, Pencil, Phone, Plus, RefreshCw, Search, ShieldCheck, Trash2, UserRoundPlus, Users, X } from "lucide-react";
import instance from "../api/axiosInstance";
import { AuthContext } from "../AuthProvider";
import { useToast } from "../hooks/useToast";
import { formatApiError } from "../utils/apiErrors";
import StaffAvatar from "./staff/StaffAvatar";
import StaffForm from "./staff/StaffForm";
import "./staff/staff.css";

function accountStatus(person) {
  if (!person.user) return "No account";
  return person.user_is_active && !person.user_is_deactivated ? "Active" : "Inactive";
}

const PAGE_SIZE = 10;

export default function Staff() {
  const { can } = useContext(AuthContext);
  const { notify } = useToast();
  const [staff, setStaff] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [roles, setRoles] = useState([]);
  const [rolesLoading, setRolesLoading] = useState(false);
  const [rolesError, setRolesError] = useState("");
  const editorRef = useRef(null);
  const addRef = useRef(null);
  const canLoadRoles = can("users.create") || can("users.update") || can("users.assign_role");

  const fetchStaff = useCallback(async () => {
    setLoading(true);
    setError("");
    try { const response = await instance.get("/staff/"); setStaff(Array.isArray(response.data) ? response.data : response.data.results || []); }
    catch (reason) { setError(formatApiError(reason, "Could not load the staff directory.")); }
    finally { setLoading(false); }
  }, []);
  const fetchRoles = useCallback(async () => {
    if (!canLoadRoles) return;
    setRolesLoading(true);
    setRolesError("");
    try { const response = await instance.get("/staff/account-options/"); setRoles(response.data); }
    catch (reason) { setRolesError(formatApiError(reason, "Could not load access roles.")); }
    finally { setRolesLoading(false); }
  }, [canLoadRoles]);
  useEffect(() => { fetchStaff(); }, [fetchStaff]);
  useEffect(() => { fetchRoles(); }, [fetchRoles]);
  useEffect(() => {
    if (!editor) return;
    editorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    editorRef.current?.querySelector('input[name="name"]')?.focus({ preventScroll: true });
  }, [editor]);

  const visible = useMemo(() => {
    const search = query.trim().toLowerCase();
    return staff.filter((person) => {
      const matchesStatus = filter === "all" || (filter === "linked" ? Boolean(person.user) : !person.user);
      return matchesStatus && (!search || [person.name, person.role, person.email, person.phone_number, person.username, person.account_role_name].some((value) => String(value || "").toLowerCase().includes(search)));
    }).sort((a, b) => a.name.localeCompare(b.name));
  }, [staff, query, filter]);
  const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const rows = visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const linkedCount = staff.filter((person) => person.user).length;
  const activeCount = staff.filter((person) => accountStatus(person) === "Active").length;
  const closeEditor = () => { setEditor(null); addRef.current?.focus(); };
  const save = async (payload) => {
    const id = editor.record?.id;
    const options = { headers: { "Content-Type": "multipart/form-data" } };
    const response = id ? await instance.put(`/staff/${id}/`, payload, options) : await instance.post("/staff/", payload, options);
    setStaff((current) => id ? current.map((person) => person.id === id ? response.data : person) : [...current, response.data]);
    closeEditor();
    notify(id ? "Staff details and account updated." : "Staff member created.", "success");
  };
  const remove = async (person) => {
    if (!window.confirm(`Delete ${person.name}'s staff profile?${person.user ? " Their linked login account will be deactivated." : ""}`)) return;
    setDeleting(person.id);
    setError("");
    try {
      await instance.delete(`/staff/${person.id}/`);
      setStaff((current) => current.filter((item) => item.id !== person.id));
      if (editor?.record?.id === person.id) closeEditor();
      notify("Staff profile deleted.", "success");
    } catch (reason) { setError(formatApiError(reason, "Could not delete this staff member.")); }
    finally { setDeleting(null); }
  };

  return <div className="staff-workspace">
    <header className="staff-page-heading">
      <div><span className="staff-eyebrow">PEOPLE</span><h1>Staff directory</h1><p>Your team and their workspace access, in one place.</p></div>
      {can("staff.create") && <button ref={addRef} type="button" className="staff-button is-primary" onClick={() => setEditor({ record: null })}><Plus size={17} />Add staff member</button>}
    </header>
    <div className="staff-stats">
      {[{ label: "Total staff", value: staff.length, hint: "People in your team", Icon: Users, tone: "team" },
        { label: "Active accounts", value: activeCount, hint: "Ready to sign in", Icon: ShieldCheck, tone: "active" },
        { label: "Without a login", value: staff.length - linkedCount, hint: "Add access from their profile", Icon: UserRoundPlus, tone: "pending" }].map((stat) => { const { label, value, hint, tone } = stat; const Icon = stat.Icon; return <div key={label} className="staff-stat"><span className={`staff-stat-icon is-${tone}`}><Icon size={20} /></span><div><span>{label}</span><strong>{loading ? "..." : value}</strong><small>{hint}</small></div></div>; })}
    </div>
    {editor && <div ref={editorRef} className="staff-editor-anchor"><StaffForm key={editor.record?.id || "new"} record={editor.record} roles={roles} rolesLoading={rolesLoading} rolesError={rolesError} onRetryRoles={fetchRoles} can={can} onClose={closeEditor} onSave={save} /></div>}
    <section className="staff-directory" aria-label="Staff directory">
      <div className="staff-directory-heading"><div><h2>Team members <span>{staff.length}</span></h2><p>Keep profiles up to date and manage login access.</p></div><button type="button" className="staff-icon-button" onClick={fetchStaff} disabled={loading} aria-label="Refresh staff directory"><RefreshCw size={16} className={loading ? "staff-spin" : ""} /></button></div>
      <div className="staff-toolbar">
        <div className="staff-filters" role="group" aria-label="Filter staff accounts">{[["all", "All staff"], ["linked", "With an account"], ["unlinked", "No account"]].map(([value, label]) => <button key={value} type="button" className={filter === value ? "is-selected" : ""} aria-pressed={filter === value} onClick={() => { setFilter(value); setPage(1); }}>{label}</button>)}</div>
        <label className="staff-search"><Search size={16} /><span className="sr-only">Search staff</span><input type="search" placeholder="Search name, role or contact..." value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} />{query && <button type="button" aria-label="Clear search" onClick={() => { setQuery(""); setPage(1); }}><X size={14} /></button>}</label>
      </div>
      {error && <div className="staff-error" role="alert"><CircleAlert size={19} /><p>{error}</p><button type="button" className="staff-button" onClick={fetchStaff}>Try again</button></div>}
      {loading ? <div className="staff-loading" role="status" aria-label="Loading staff" aria-busy="true">{[0, 1, 2, 3].map((index) => <div key={index}><i /><span /><span /></div>)}</div> : !rows.length ? <div className="staff-empty"><span><Users size={27} /></span><h3>{query || filter !== "all" ? "No matching staff" : "Build your team directory"}</h3><p>{query || filter !== "all" ? "Try a different search or account filter." : "Add your first staff member and create their login in the same form."}</p>{!staff.length && can("staff.create") && <button type="button" className="staff-button is-primary" onClick={() => setEditor({ record: null })}><Plus size={15} />Add staff member</button>}</div> : <>
        <div className="staff-table-header" aria-hidden="true"><span>Staff member</span><span>Contact details</span><span>Login account</span><span>Status</span><span>Actions</span></div>
        <ul className="staff-list">{rows.map((person) => {
          const status = accountStatus(person);
          return <li key={person.id} className="staff-row">
            <div className="staff-person"><StaffAvatar name={person.name} photo={person.photo} /><div><strong>{person.name}</strong><span>{person.role}</span></div></div>
            <div className="staff-contact"><a href={`tel:${person.phone_number}`}><Phone size={13} />{person.phone_number}</a>{person.email ? <a href={`mailto:${person.email}`} title={person.email}><Mail size={13} />{person.email}</a> : <span className="staff-muted">No email added</span>}</div>
            <div className="staff-login">{person.user ? <><strong><KeyRound size={13} />{person.username}</strong><span>{person.account_role_name || "No access role"}</span></> : <><span className="staff-muted">No login account</span>{can("staff.update") && can("users.create") && <button type="button" onClick={() => setEditor({ record: person })}>Add login access</button>}</>}</div>
            <div><span className={`staff-status is-${status === "Active" ? "active" : status === "Inactive" ? "inactive" : "none"}`}><i />{status}</span></div>
            <div className="staff-actions">{can("staff.update") && <button type="button" className="staff-button staff-edit-button" aria-label={`Edit ${person.name}`} onClick={() => setEditor({ record: person })}><Pencil size={14} />Edit</button>}{can("staff.delete") && (!person.user || can("users.deactivate")) && <button type="button" className="staff-icon-button is-danger" aria-label={`Delete ${person.name}`} disabled={deleting !== null} onClick={() => remove(person)}><Trash2 size={15} /></button>}</div>
          </li>;
        })}</ul>
        <div className="staff-pagination"><span>Showing {(currentPage - 1) * PAGE_SIZE + 1}&ndash;{Math.min(currentPage * PAGE_SIZE, visible.length)} of {visible.length} staff members</span><div><button type="button" className="staff-icon-button" aria-label="Previous page" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={16} /></button><span>{currentPage} / {pages}</span><button type="button" className="staff-icon-button" aria-label="Next page" disabled={currentPage >= pages} onClick={() => setPage(currentPage + 1)}><ChevronRight size={16} /></button></div></div>
      </>}
    </section>
  </div>;
}
