import { ChevronDown, LogOut, Settings, User } from "lucide-react";
import { useContext, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AuthContext } from "../../AuthProvider";

export default function UserMenu() {
  const { user, logout } = useContext(AuthContext);
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  const handleLogout = async () => {
    await logout();
    navigate("/", { replace: true });
  };

  const items = [
    { label: "About Me", icon: User, path: "/admin/dashboard/about-me" },
    { label: "Settings", icon: Settings, path: "/admin/dashboard/settings" },
  ];

  return (
    <div className="relative">
      <button type="button" className="workspace-user-button" aria-label="Account menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <div className="workspace-user-avatar bg-cyan-700 text-white">
          {(user?.first_name || user?.username || "U").slice(0, 1).toUpperCase()}
        </div>
        <div className="workspace-user-copy">
          <div className="workspace-user-name">{user?.first_name || user?.username || "User"}</div>
          <div className="workspace-user-role">{user?.role_details?.name || user?.role_slug}</div>
        </div>
        <ChevronDown size={14} className="workspace-user-chevron" aria-hidden="true" />
      </button>
      {open ? (
        <div className="absolute right-0 z-50 mt-2 w-56 rounded-lg border border-slate-200 bg-white p-2 shadow-xl">
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <Link key={item.label} to={item.path} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-slate-700 hover:bg-slate-100" onClick={() => setOpen(false)}>
                <Icon className="h-4 w-4 shrink-0" /> {item.label}
              </Link>
            );
          })}
          <button className="mt-1 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-red-600 hover:bg-red-50" onClick={handleLogout}>
            <LogOut className="h-4 w-4 shrink-0" /> Logout
          </button>
        </div>
      ) : null}
    </div>
  );
}
