import { PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import { useContext, useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import { AuthContext } from "../../AuthProvider";
import { mediaUrl } from "../../utils/mediaUrl";
import { filterByPermission, isItemActive } from "./navUtils";
import { navigationModules } from "./navigationConfig";
import SidebarGroup from "./SidebarGroup";
import SidebarItem from "./SidebarItem";
import BrandLogo from "../shared/BrandLogo";
import { BRAND } from "../../brand";

export default function Sidebar({ collapsed, onCollapsedChange, onNavigate, onClose }) {
  const { user, can } = useContext(AuthContext);
  const location = useLocation();
  const [openGroup, setOpenGroup] = useState("");

  const modules = useMemo(
    () => filterByPermission(navigationModules, can),
    [can],
  );

  const logo = mediaUrl(user?.tenant?.logo);

  useEffect(() => {
    const activeGroup = modules.find(
      (item) => item.children?.length && isItemActive(item, location.pathname),
    );

    if (activeGroup) setOpenGroup(activeGroup.label);
  }, [location.pathname, modules]);

  return (
    <aside
      className={`
        flex h-full flex-col
        border-r border-slate-200
        bg-white
        text-slate-600
        transition-all duration-300 ease-in-out
        ${collapsed ? "w-16" : onClose ? "w-full" : "w-60"}
      `}
    >
      {/* Branding Header */}
      <div className="workspace-sidebar-brand border-b border-slate-100">
        {!collapsed && (
          <>
            {logo ? (
              <img
                src={logo}
                alt={user?.tenant?.name || "School logo"}
                className="workspace-brand-icon rounded-lg border border-slate-200 bg-white object-contain p-1"
              />
            ) : (
              <BrandLogo variant="symbol" width={36} decorative />
            )}

            <div className="min-w-0 flex-1">
              <div className="workspace-brand-title truncate font-semibold tracking-[-0.2px] text-slate-900">
                {user?.tenant?.name || BRAND.name}
              </div>

              <div className="workspace-brand-subtitle truncate font-medium text-slate-400">
                {user?.role_details?.name || user?.role_slug || "Admin"}
              </div>
            </div>
          </>
        )}

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="ml-auto flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-600 lg:hidden"
          >
            <X size={20} aria-hidden="true" />
          </button>
        )}

        <button
          type="button"
          onClick={() => onCollapsedChange(!collapsed)}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className={`
            workspace-sidebar-toggle hidden shrink-0 items-center justify-center
            text-slate-400
            transition-all duration-200
            hover:bg-slate-100 hover:text-slate-800
            lg:flex
            ${collapsed ? "mx-auto" : "ml-auto"}
          `}
        >
          {collapsed ? (
            <PanelLeftOpen className="h-[17px] w-[17px]" />
          ) : (
            <PanelLeftClose className="h-[17px] w-[17px]" />
          )}
        </button>
      </div>

      {/* Navigation */}
      <nav className="flex-1 space-y-1 overflow-y-auto px-2.5 py-4">
        {modules.map((item) =>
          item.children?.length ? (
            <SidebarGroup
              key={item.label}
              item={item}
              collapsed={collapsed}
              open={openGroup === item.label}
              onToggle={() =>
                setOpenGroup((current) =>
                  current === item.label ? "" : item.label,
                )
              }
              onNavigate={onNavigate}
            />
          ) : (
            <SidebarItem
              key={item.label}
              item={item}
              collapsed={collapsed}
              active={isItemActive(item, location.pathname)}
              onClick={onNavigate}
            />
          ),
        )}
      </nav>

      {/* Footer */}
      <div className="shrink-0 border-t border-slate-100 px-3 py-3">
        <div className="flex justify-center py-1">
          <BrandLogo variant={collapsed ? "symbol" : "horizontal"} width={collapsed ? 32 : 152} />
        </div>
      </div>
    </aside>
  );
}
