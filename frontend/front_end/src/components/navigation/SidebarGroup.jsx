import { NavLink, useLocation } from "react-router-dom";
import SidebarItem from "./SidebarItem";
import { isItemActive } from "./navUtils";

export default function SidebarGroup({
  item,
  collapsed,
  open,
  onToggle,
  onNavigate,
}) {
  const location = useLocation();
  const active = isItemActive(item, location.pathname);

  return (
    <div className="relative">
      {/* Parent Navigation Item */}
      <SidebarItem
        item={item}
        collapsed={collapsed}
        active={active}
        onClick={onToggle}
      />

      {/* Expanded Submenu */}
      {open && !collapsed && (
        <div className="mt-1 ml-2 space-y-0.5 rounded-lg border border-slate-200 bg-slate-50 p-1">
          {item.children.map((child) => {
            const Icon = child.icon;

            return (
              <NavLink
                key={`${child.label}-${child.path}`}
                to={child.path}
                onClick={onNavigate}
                className={({ isActive }) =>
                  `
                    group flex items-center gap-2
                    rounded-md px-2 py-[6px]
                    text-[11.5px] font-medium leading-4
                    transition-all duration-150
                    ${
                      isActive
                        ? "bg-blue-600 text-white shadow-sm"
                        : "text-slate-500 hover:bg-white hover:text-slate-700"
                    }
                  `
                }
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />

                <span className="min-w-0 truncate">{child.label}</span>
              </NavLink>
            );
          })}
        </div>
      )}

      {/* Collapsed Sidebar Submenu */}
      {open && collapsed && (
        <div className="absolute left-full top-0 z-50 ml-2 w-52 rounded-lg border border-slate-200 bg-white p-2 shadow-[0_8px_25px_rgba(31,45,71,0.12)]">
          <div className="mb-1.5 border-b border-slate-100 px-2 pb-2">
            <div className="text-[12px] font-semibold text-slate-800">
              {item.label}
            </div>
          </div>

          <div className="space-y-0.5">
            {item.children.map((child) => {
              const Icon = child.icon;

              return (
                <NavLink
                  key={`${child.label}-${child.path}`}
                  to={child.path}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    `
                      flex items-center gap-2
                      rounded-md px-2 py-1.5
                      text-[11.5px] font-medium
                      transition-colors duration-150
                      ${
                        isActive
                          ? "bg-blue-600 text-white"
                          : "text-slate-500 hover:bg-slate-50 hover:text-slate-700"
                      }
                    `
                  }
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />

                  <span className="min-w-0 truncate">{child.label}</span>
                </NavLink>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
