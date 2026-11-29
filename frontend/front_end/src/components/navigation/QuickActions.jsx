import { Plus } from "lucide-react";
import { useContext, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AuthContext } from "../../AuthProvider";
import { filterByPermission } from "./navUtils";
import { quickActions } from "./navigationConfig";

export default function QuickActions() {
  const { can } = useContext(AuthContext);
  const [open, setOpen] = useState(false);
  const actions = useMemo(() => filterByPermission(quickActions, can), [can]);

  if (!actions.length) return null;

  return (
    <div className="relative">
      <button aria-label="Quick actions" className="workspace-quick-actions bg-cyan-700 font-semibold text-white shadow-sm hover:bg-cyan-800" onClick={() => setOpen((value) => !value)}>
        <Plus className="h-4 w-4 shrink-0" /> <span className="workspace-quick-actions-label">Actions</span>
      </button>
      {open ? (
        <div className="absolute right-0 z-50 mt-2 w-56 rounded-lg border border-slate-200 bg-white p-2 shadow-xl">
          {actions.map((action) => {
            const Icon = action.icon;
            return (
              <Link key={action.label} to={action.path} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-slate-700 hover:bg-slate-100" onClick={() => setOpen(false)}>
                <Icon className="h-4 w-4 shrink-0" /> {action.label}
              </Link>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
