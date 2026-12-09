import ValidatedForm from "../shared/ValidatedForm";
import ToastMessage from "../shared/ToastMessage.jsx";
import { useToastState } from "../../hooks/useToast.js";
import CreateFormSection from "../shared/CreateFormSection";
import { Fragment, useCallback, useContext, useEffect, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
import DataTable from "../shared/DataTable";
import PageHeader from "../shared/PageHeader";
import { AuthContext } from "../../AuthProvider";
import { apiCreate, apiDelete, apiPost, apiUpdate, useApiResource } from "../../hooks/useApiResource";
import { formatApiError } from "../../utils/apiErrors";

const emptyRole = { name: "", slug: "", description: "", is_active: true };
const fixedRoleSlugs = new Set(["super-admin", "super_admin", "student"]);

function inputClass() {
  return "w-full rounded-md border border-gray-200 px-3 py-2 text-sm outline-none focus:border-cyan-600 disabled:bg-slate-50 disabled:text-slate-400";
}

function errorMessage(error, fallback) {
  const data = error?.response?.data;
  return formatApiError(data && typeof data === "object" ? data : error?.message, fallback);
}

function PermissionCheckbox({ checked, mixed = false, disabled, saving = false, label, onChange }) {
  const input = useRef(null);
  useEffect(() => { if (input.current) input.current.indeterminate = mixed; }, [mixed]);
  return <label className={"inline-flex min-h-8 min-w-8 items-center justify-center rounded-md transition-colors motion-reduce:transition-none " + (disabled ? "cursor-default opacity-50" : saving ? "cursor-wait" : "cursor-pointer hover:bg-cyan-50")}>
    <input ref={input} type="checkbox" className="h-4 w-4 accent-cyan-700" aria-label={label} aria-checked={mixed ? "mixed" : checked} checked={checked} disabled={disabled} aria-disabled={disabled || saving} onChange={(event) => { if (!saving) onChange(event.target.checked); }} />
  </label>;
}

export default function RoleManagementPage() {
  const { user, tenant, can, hydrate } = useContext(AuthContext);
  const roles = useApiResource("/v1/roles/", { immediate: false, fetchAllPages: true });
  const matrix = useApiResource("/v1/roles/matrix/", { immediate: false });
  const fetchRoles = roles.refetch;
  const fetchMatrix = matrix.refetch;
  const [form, setForm] = useState(emptyRole);
  const [editingId, setEditingId] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [expanded, setExpanded] = useState({});
  const [, setMessage] = useToastState();
  const [error, setError] = useState("");
  const [permissionNotice, setPermissionNotice] = useState(null);
  const [busyRoles, setBusyRoles] = useState(new Set());
  const [workspaceBusy, setWorkspaceBusy] = useState(false);
  const roleLocks = useRef(new Set());
  const workspaceLock = useRef(false);
  const canManagePermissions = can("roles.manage");
  const metadataBusy = workspaceBusy || busyRoles.size > 0;

  const refreshWorkspace = useCallback(() => Promise.allSettled([fetchRoles(), fetchMatrix()]), [fetchRoles, fetchMatrix]);
  useEffect(() => { refreshWorkspace(); }, [refreshWorkspace, user?.id, tenant?.id]);
  useEffect(() => {
    if (matrix.data?.groups) {
      setExpanded((current) => Object.fromEntries(Object.keys(matrix.data.groups).map((module) => [module, current[module] ?? true])));
    }
  }, [matrix.data?.groups]);

  const updateRole = (updated) => {
    matrix.setData((current) => current?.roles ? { ...current, roles: current.roles.map((role) => role.id === updated.id ? { ...role, ...updated } : role) } : current);
    roles.setData((current) => {
      const merge = (rows) => rows.map((role) => role.id === updated.id ? { ...role, ...updated } : role);
      return Array.isArray(current) ? merge(current) : current?.results ? { ...current, results: merge(current.results) } : current;
    });
  };

  const togglePermissions = async (role, selected, enabled) => {
    if (!canManagePermissions || fixedRoleSlugs.has(role.slug) || roleLocks.current.has(role.id) || workspaceLock.current || matrix.loading || !selected.length) return;
    roleLocks.current.add(role.id);
    setBusyRoles((current) => new Set(current).add(role.id));
    setPermissionNotice({ error: false, text: "Saving permissions for " + role.name + "..." });
    const codes = new Set(role.permission_codes || []);
    const ids = new Set(role.permissions || []);
    for (const permission of selected) {
      if (enabled) { codes.add(permission.code); ids.add(permission.id); }
      else { codes.delete(permission.code); ids.delete(permission.id); }
    }
    updateRole({ ...role, permission_codes: [...codes], permissions: [...ids] });
    try {
      const saved = await apiPost("/v1/roles/set-permission/", {
        role: role.id, permissions: selected.map((permission) => permission.id), enabled,
      });
      updateRole(saved);
      setPermissionNotice({ error: false, text: "Permissions saved for " + role.name + "." });
      if (user?.role === role.id || user?.role_details?.id === role.id) await hydrate?.();
    } catch (failure) {
      updateRole(role);
      setPermissionNotice({ error: true, text: "Could not save permissions for " + role.name + ". " + errorMessage(failure, "Please try again.") + " Your previous selection has been restored." });
    } finally {
      roleLocks.current.delete(role.id);
      setBusyRoles((current) => { const next = new Set(current); next.delete(role.id); return next; });
    }
  };

  const closeForm = () => { setCreateOpen(false); setEditingId(null); setForm(emptyRole); };
  const runWorkspaceMutation = async (operation, success, afterSave) => {
    if (workspaceLock.current || roleLocks.current.size) return;
    workspaceLock.current = true;
    setWorkspaceBusy(true);
    setError("");
    setMessage("");
    try {
      await operation();
      afterSave?.();
      setMessage(success);
      await refreshWorkspace();
    } catch (failure) { setError(errorMessage(failure, "Could not save this change. Please try again.")); }
    finally { workspaceLock.current = false; setWorkspaceBusy(false); }
  };

  const saveRole = async (event) => {
    event.preventDefault();
    if (!form.name.trim()) { setError("Role name is required."); return; }
    // Permission edits are saved by the matrix; metadata updates cannot replace them.
    const payload = { name: form.name.trim(), slug: form.slug.trim(), description: form.description, is_active: form.is_active };
    await runWorkspaceMutation(
      () => editingId ? apiUpdate("/v1/roles/" + editingId + "/", payload) : apiCreate("/v1/roles/", payload),
      editingId ? "Role updated." : "Role created.", closeForm,
    );
  };

  const cloneRole = async (role) => {
    if (workspaceLock.current || roleLocks.current.size) return;
    const name = window.prompt("Clone role name", role.name + " Copy");
    if (!name?.trim()) return;
    await runWorkspaceMutation(() => apiPost("/v1/roles/" + role.id + "/clone/", { name: name.trim() }), "Role cloned.");
  };

  const deleteRole = async (role) => {
    if (workspaceLock.current || roleLocks.current.size || !window.confirm("Delete " + role.name + "?")) return;
    await runWorkspaceMutation(() => apiDelete("/v1/roles/" + role.id + "/"), "Role deleted.");
  };

  const columns = [
    { key: "name", label: "Role", render: (row) => <span className="inline-flex flex-wrap items-center gap-2">{row.name}{row.slug === "teacher" && <span className="rounded border border-cyan-100 bg-cyan-50 px-1.5 py-0.5 text-[10px] font-medium text-cyan-700">Default for teachers</span>}</span> },
    { key: "slug", label: "Slug" },
    { key: "user_count", label: "Users" },
    { key: "is_system", label: "System", render: (row) => row.is_system ? "Yes" : "No" },
    { key: "is_active", label: "Status", render: (row) => row.is_active ? "Active" : "Inactive" },
  ];
  const matrixRoles = matrix.data?.roles || [];
  const manageableRoles = roles.results.filter((role) => !fixedRoleSlugs.has(role.slug));
  const groups = matrix.data?.groups || {};

  return <div className="space-y-5">
    <PageHeader title="Roles & Permissions" description="Create custom roles and manage access through a permission matrix." />
    <p className="text-xs text-slate-500">New teachers use the Teacher role with teaching permissions enabled by default. Changes below save automatically.</p>

    {error && !createOpen && <ToastMessage message={error} type="error" />}

    {(can("roles.create") || (editingId && can("roles.update"))) && <CreateFormSection label={editingId ? "Edit role" : "New role"} open={createOpen} busy={metadataBusy} onOpenChange={(open) => { if (open) { setForm(emptyRole); setEditingId(null); setCreateOpen(true); } else closeForm(); }}>
      <ValidatedForm className="rounded-md border border-slate-200 bg-white p-4" error={error} onSubmit={saveRole}>
        <fieldset disabled={metadataBusy} className="grid gap-4 md:grid-cols-[1fr_1fr_2fr_auto] md:items-end">
          <label className="text-sm"><span className="mb-1 block font-medium text-gray-700">Name</span><input required className={inputClass()} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
          <label className="text-sm"><span className="mb-1 block font-medium text-gray-700">Slug</span><input className={inputClass()} aria-label="Role slug" disabled={Boolean(editingId) && form.slug === "teacher"} value={form.slug} onChange={(event) => setForm({ ...form, slug: event.target.value })} /></label>
          <label className="text-sm"><span className="mb-1 block font-medium text-gray-700">Description</span><input className={inputClass()} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
          <button className="inline-flex items-center justify-center gap-2 rounded-md bg-cyan-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{workspaceBusy && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}{editingId ? "Update" : "Create"}</button>
        </fieldset>
      </ValidatedForm>
    </CreateFormSection>}

    <DataTable title="Role List" columns={columns} rows={manageableRoles} loading={roles.loading} error={roles.error}
      actions={(row) => [
        ...(can("roles.update") ? [{ label: "Edit", onClick: () => { if (!metadataBusy) { setEditingId(row.id); setForm({ name: row.name, slug: row.slug, description: row.description || "", is_active: row.is_active }); setCreateOpen(true); setError(""); } } }] : []),
        ...(can("roles.clone") ? [{ label: "Clone", onClick: () => cloneRole(row) }] : []),
        ...(can("roles.delete") && row.slug !== "teacher" ? [{ label: "Delete", onClick: () => deleteRole(row) }] : []),
      ]}
    />

    <section className="overflow-hidden rounded-md border border-slate-200 bg-white" aria-label="Permission matrix" aria-busy={matrix.loading || busyRoles.size > 0}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 p-4">
        <div><h3 className="font-semibold text-gray-900">Permission matrix</h3><p className="mt-1 text-xs text-slate-500">{canManagePermissions ? "Use a module checkbox to select all its permissions. A dash means some are selected." : "You have read-only access to these permissions."}</p></div>
        <div className="flex gap-2 text-xs"><button type="button" className="rounded-md border border-gray-200 px-3 py-1.5" onClick={() => setExpanded(Object.fromEntries(Object.keys(groups).map((module) => [module, true])))}>Expand all</button><button type="button" className="rounded-md border border-gray-200 px-3 py-1.5" onClick={() => setExpanded(Object.fromEntries(Object.keys(groups).map((module) => [module, false])))}>Collapse all</button></div>
      </div>
      <div className="min-h-9 border-b border-slate-100 px-4 py-2 text-xs"><p role={permissionNotice?.error ? "alert" : "status"} aria-atomic="true" className={permissionNotice?.error ? "text-red-700" : busyRoles.size > 0 ? "text-slate-500" : "text-emerald-700"}>{busyRoles.size > 0 ? "Saving permissions..." : permissionNotice?.text}</p></div>
      {matrix.error ? <div className="p-4 text-sm text-red-700" role="alert">{matrix.error}<button type="button" className="ml-3 rounded border border-gray-200 px-2 py-1 text-slate-600" onClick={() => fetchMatrix().catch(() => {})}>Try again</button></div> : !matrix.data ? <div className="p-6 text-sm text-slate-500" role="status">Loading permissions...</div> : !matrixRoles.length ? <p className="p-6 text-sm text-slate-500">No editable roles available.</p> : <div className="max-h-[70vh] overflow-auto">
        <table className="min-w-full divide-y divide-gray-200 text-sm">
          <thead className="sticky top-0 z-10 bg-gray-50"><tr><th scope="col" className="px-4 py-2.5 text-left font-semibold text-gray-600">Permission</th>{matrixRoles.map((role) => <th scope="col" key={role.id} className="px-3 py-2.5 text-center font-semibold text-gray-600"><span className="inline-flex items-center gap-2 whitespace-nowrap">{role.name}<LoaderCircle className={"h-3.5 w-3.5 shrink-0 " + (busyRoles.has(role.id) ? "animate-spin motion-reduce:animate-none" : "invisible")} aria-hidden={!busyRoles.has(role.id)} aria-label={"Saving " + role.name + " permissions"} /></span></th>)}</tr></thead>
          <tbody className="divide-y divide-gray-100">
            {Object.entries(groups).map(([module, permissions]) => <Fragment key={module}>
              <tr className="bg-gray-50"><th scope="row" className="px-4 py-1.5 text-left font-semibold text-gray-900"><button type="button" className="inline-flex min-h-8 items-center gap-2 text-left capitalize" aria-expanded={Boolean(expanded[module])} onClick={() => setExpanded((current) => ({ ...current, [module]: !current[module] }))}><span className="w-3 text-cyan-700" aria-hidden="true">{expanded[module] ? "\u2212" : "+"}</span>{module.replaceAll("_", " ")}</button></th>
                {matrixRoles.map((role) => {
                  const count = permissions.filter((permission) => role.permission_codes?.includes(permission.code)).length;
                  return <td key={role.id} className="px-3 py-0.5 text-center"><PermissionCheckbox checked={count === permissions.length && count > 0} mixed={count > 0 && count < permissions.length} disabled={!canManagePermissions || fixedRoleSlugs.has(role.slug) || workspaceBusy || matrix.loading} saving={busyRoles.has(role.id)} label={role.name + ": all " + module + " permissions"} onChange={(enabled) => togglePermissions(role, permissions, enabled)} /></td>;
                })}
              </tr>
              {expanded[module] && permissions.map((permission) => <tr key={permission.code}><th scope="row" className="py-1 pl-9 pr-4 text-left font-normal text-gray-700">{permission.label}</th>{matrixRoles.map((role) => <td key={role.id} className="px-3 py-0.5 text-center"><PermissionCheckbox checked={role.permission_codes?.includes(permission.code) || false} disabled={!canManagePermissions || fixedRoleSlugs.has(role.slug) || workspaceBusy || matrix.loading} saving={busyRoles.has(role.id)} label={role.name + ": " + permission.label} onChange={(enabled) => togglePermissions(role, [permission], enabled)} /></td>)}</tr>)}
            </Fragment>)}
          </tbody>
        </table>
      </div>}
    </section>
  </div>;
}
