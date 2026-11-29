import "../navigation/workspace-header.css";
import PageSearch from "../navigation/search/PageSearch";
import ThemeSwitcher from "../../theme/ThemeSwitcher";
import BrandLogo from "../shared/BrandLogo";
import { useContext, useMemo, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import {
  Bell,
  BookOpen,
  CalendarCheck,
  CalendarDays,
  ClipboardCheck,
  FileText,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  Settings,
  User,
  Users,
  X,
} from "lucide-react";
import { AuthContext } from "../../AuthProvider";
import usePermissions from "../../hooks/usePermissions";

const navItems = [
  { label: "Dashboard", path: "/teacher/dashboard", icon: LayoutDashboard, end: true },
  { label: "My Profile", path: "/teacher/dashboard/profile", icon: User },
  { label: "My Classes", path: "/teacher/dashboard/classes", icon: BookOpen, permission: "batches.view" },
  { label: "My Students", path: "/teacher/dashboard/students", icon: Users, permission: "students.view" },
  { label: "Attendance", path: "/teacher/dashboard/attendance", icon: CalendarCheck, permission: "attendance.view" },
  { label: "Marks", path: "/teacher/dashboard/marks", icon: GraduationCap, permission: "assessments.view" },
  { label: "Assessments", path: "/teacher/dashboard/assessments", icon: ClipboardCheck, permission: "assessments.view" },
  { label: "Exams", path: "/teacher/dashboard/exams", icon: GraduationCap, permission: "assessments.view" },
  { label: "Assignments", path: "/teacher/dashboard/assignments", icon: FileText, permission: "assessments.view" },
  { label: "Announcements", path: "/teacher/dashboard/announcements", icon: Megaphone },
  { label: "Notifications", path: "/teacher/dashboard/notifications", icon: Bell, permission: "notifications.view" },
  { label: "Timetable", path: "/teacher/dashboard/timetable", icon: CalendarDays, permission: "batches.view" },
  { label: "Settings", path: "/teacher/dashboard/settings", icon: Settings },
];

const pageTitles = Object.fromEntries(navItems.map((item) => [item.path, item.label]));

function TeacherSidebar({ items, onNavigate }) {
  const { user, logout } = useContext(AuthContext);
  const name = user?.profile?.name || [user?.first_name, user?.last_name].filter(Boolean).join(" ") || user?.username || "Teacher";

  const handleLogout = async () => {
    await logout();
    window.location.assign("/");
  };

  return (
    <aside className="flex h-full flex-col border-r border-slate-200 bg-white text-slate-600">
      <div className="workspace-sidebar-brand border-b border-slate-100">
        <div className="flex min-w-0 items-center gap-2">
          <div className="workspace-brand-icon grid place-items-center rounded-lg bg-slate-700 font-bold text-white">
            {name.charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0">
            <p className="workspace-brand-title truncate font-semibold text-slate-900">{name}</p>
            <p className="workspace-brand-subtitle truncate text-slate-400">Teacher Portal</p>
          </div>
        </div>
      </div>

      <nav className="flex-1 space-y-0.5 overflow-y-auto p-2">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.path}
              to={item.path}
              end={item.end}
              onClick={onNavigate}
              className={({ isActive }) =>
                `group flex items-center gap-2 rounded-md px-2 py-2 text-sm font-medium transition ${
                  isActive ? "bg-blue-50 text-blue-700" : "text-slate-500 hover:bg-slate-50 hover:text-slate-700"
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <Icon className={"h-4 w-4 shrink-0 " + (isActive ? "text-blue-600" : "text-slate-400 group-hover:text-slate-600")} />
                  <span className="truncate">{item.label}</span>
                </>
              )}
            </NavLink>
          );
        })}
      </nav>

      <div className="border-t border-slate-100 p-2">
        <div className="px-2 py-3"><BrandLogo width={152} /></div>
        <button
          onClick={handleLogout}
          className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-sm font-medium text-slate-500 transition hover:bg-slate-50 hover:text-slate-700"
        >
          <LogOut className="h-4 w-4 shrink-0" />
          Logout
        </button>
      </div>
    </aside>
  );
}

export default function TeacherDashboard() {
  const { user } = useContext(AuthContext);
  const { hasPermission } = usePermissions();
  const location = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const name = user?.profile?.name || user?.first_name || user?.username || "Teacher";
  const items = useMemo(() => navItems.filter((item) => !item.permission || hasPermission(item.permission)), [hasPermission]);
  const title = pageTitles[location.pathname] || "Teacher Portal";


  return (
    <div className="min-h-screen bg-slate-100 text-slate-950">
      <div className="fixed inset-y-0 left-0 z-30 hidden w-60 lg:block">
        <TeacherSidebar items={items} />
      </div>

      <div className={`fixed inset-0 z-50 lg:hidden ${drawerOpen ? "" : "pointer-events-none"}`}>
        <button
          className={`absolute inset-0 bg-slate-950/50 transition-opacity ${drawerOpen ? "opacity-100" : "opacity-0"}`}
          onClick={() => setDrawerOpen(false)}
          aria-label="Close navigation"
        />
        <aside className={`absolute inset-y-0 left-0 w-80 max-w-[88vw] transition-transform duration-300 ${drawerOpen ? "translate-x-0" : "-translate-x-full"}`}>
          <button
            onClick={() => setDrawerOpen(false)}
            className="absolute right-3 top-3 z-10 rounded-lg p-2 text-slate-500 hover:bg-slate-50 hover:text-slate-700"
            aria-label="Close menu"
          >
            <X size={20} />
          </button>
          <TeacherSidebar items={items} onNavigate={() => setDrawerOpen(false)} />
        </aside>
      </div>

      <div className="lg:pl-60">
        <header className="workspace-topbar sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
          <div className="workspace-topbar-inner">
            <button
              onClick={() => setDrawerOpen(true)}
              className="workspace-header-icon lg:hidden"
              aria-label="Open navigation"
            >
              <Menu size={22} />
            </button>
            <div className="page-search-context min-w-0">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Teacher Portal</p>
              <h1 className="truncate text-base font-semibold text-slate-950">{title}</h1>
            </div>
            <PageSearch navigation={items} portal="teacher" />
            <ThemeSwitcher />
            {hasPermission("notifications.view") ? (
              <NavLink to="/teacher/dashboard/notifications" className="workspace-header-icon relative" aria-label="Notifications">
                <Bell className="h-4.5 w-4.5" />
                <span className="workspace-notification-dot absolute rounded-full bg-cyan-600" />
              </NavLink>
            ) : null}
            <div className="workspace-header-avatar hidden shrink-0 place-items-center rounded-full bg-cyan-700 font-bold text-white sm:grid">
              {name.charAt(0).toUpperCase()}
            </div>
          </div>
        </header>

        <main className="min-h-[calc(100vh-3.5rem)] p-2 sm:p-3">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
