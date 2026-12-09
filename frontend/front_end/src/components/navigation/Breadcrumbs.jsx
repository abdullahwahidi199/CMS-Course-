import { ChevronRight } from "lucide-react";
import { Link, useLocation } from "react-router-dom";

const labels = {
  admin: "Admin",
  dashboard: "Dashboard",
  operations: "Operations",
  users: "Users",
  students: "Students",
  roles: "Roles",
  assessments: "Assessments",
  billing: "Finance",
  stationery: "Inventory",
  reports: "Reports",
  attendance: "Attendance Reports",
  fees: "Fees Report",
  revenue: "Revenue Report",
  finance: "Finance Report",
  salaries: "Salaries Report",
  teachers: "Teachers",
  inventory: "Inventory Report",
  "stationery-sales": "Stationery Sales",
  notifications: "Notifications",
  documentation: "Documentation",
  attendence: "Attendance",
  addmission: "Admissions",
  courses: "Courses",
  classes: "Batches",
  staff: "Staff",
  settings: "Settings",
  expenses: "Expenses",
  school: "School",
  timetable: "Timetable",
  rooms: "Rooms",
  reciept: "Receipt",
  "about-me": "About Me",
};

function titleFromSegment(segment) {
  return labels[segment] || segment.replaceAll("-", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function usePageTitle() {
  const { pathname } = useLocation();
  const parts = pathname.split("/").filter(Boolean);
  return titleFromSegment(parts[parts.length - 1] || "dashboard");
}

export default function Breadcrumbs() {
  const { pathname } = useLocation();
  const parts = pathname.split("/").filter(Boolean);
  const visible = parts.filter((part, index) => part !== "admin" && (part !== "dashboard" || index === parts.length - 1));

  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1 overflow-x-auto whitespace-nowrap text-xs text-slate-500">
      {visible.map((part, index) => {
        const href = `/${parts.slice(0, parts.indexOf(part) + 1).join("/")}`;
        const isLast = index === visible.length - 1;
        return (
          <span key={`${part}-${index}`} className="inline-flex shrink-0 items-center gap-1">
            {index > 0 ? <ChevronRight aria-hidden="true" className="h-3 w-3" /> : null}
            {isLast ? <span aria-current="page" className="font-medium text-slate-700">{titleFromSegment(part)}</span> : <Link className="hover:text-cyan-700" to={href}>{titleFromSegment(part)}</Link>}
          </span>
        );
      })}
    </nav>
  );
}
