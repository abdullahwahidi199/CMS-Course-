import { Bell } from "lucide-react";
import { useState } from "react";

export default function NotificationMenu() {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button className="workspace-header-icon relative" onClick={() => setOpen((value) => !value)} aria-label="Notifications">
        <Bell className="h-4.5 w-4.5" />
        <span className="workspace-notification-dot absolute rounded-full bg-red-500" />
      </button>
      {open ? (
        <div className="absolute right-0 z-50 mt-2 w-72 rounded-lg border border-slate-200 bg-white p-3 shadow-xl">
          <div className="mb-2 text-sm font-semibold text-slate-900">Notifications</div>
          <div className="rounded-md bg-slate-50 p-3 text-sm text-slate-600">No urgent notifications.</div>
        </div>
      ) : null}
    </div>
  );
}
