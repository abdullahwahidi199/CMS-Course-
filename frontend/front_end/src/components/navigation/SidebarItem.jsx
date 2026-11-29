import { ChevronRight } from "lucide-react";
import { NavLink } from "react-router-dom";

export default function SidebarItem({ item, collapsed, active, onClick }) {
  const Icon = item.icon;

  const content = (
    <>
      <Icon
        className={`h-4 w-4 shrink-0 ${
          active
            ? "text-blue-600"
            : "text-slate-400 group-hover:text-slate-600"
        }`}
      />

      {!collapsed && (
        <span className="min-w-0 flex-1 truncate">{item.label}</span>
      )}

      {!collapsed && item.children?.length > 0 && (
        <ChevronRight
          className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ${
            active ? "rotate-90 text-blue-600" : "text-slate-400"
          }`}
        />
      )}
    </>
  );

  const className = `
    group relative flex w-full items-center gap-2
    rounded-[7px] px-2.5 py-[7px]
    text-[12px] font-medium leading-4
    transition-all duration-150
    ${
      active
        ? "bg-blue-50 text-blue-700"
        : "text-slate-500 hover:bg-slate-50 hover:text-slate-700"
    }
    ${collapsed ? "justify-center px-2" : ""}
  `;

  if (item.path && !item.children?.length) {
    return (
      <NavLink
        to={item.path}
        end={item.end}
        title={collapsed ? item.label : undefined}
        className={className}
        onClick={onClick}
      >
        {content}
      </NavLink>
    );
  }

  return (
    <button
      type="button"
      title={collapsed ? item.label : undefined}
      aria-expanded={item.children?.length ? active : undefined}
      className={className}
      onClick={onClick}
    >
      {content}
    </button>
  );
}
