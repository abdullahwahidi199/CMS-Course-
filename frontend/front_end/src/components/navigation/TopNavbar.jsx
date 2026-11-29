import "./workspace-header.css";
import ThemeSwitcher from "../../theme/ThemeSwitcher";
import { Building2, Menu } from "lucide-react";
import { useContext } from "react";
import { AuthContext } from "../../AuthProvider";
import Breadcrumbs from "./Breadcrumbs";
import NotificationMenu from "./NotificationMenu";
import QuickActions from "./QuickActions";
import UserMenu from "./UserMenu";
import PageSearch from "./search/PageSearch";

export default function TopNavbar({ onMenuClick }) {
  const { tenant, user } = useContext(AuthContext);
  const centerName = tenant?.name || user?.tenant?.name || "Education center";
  return (
    <header className="workspace-topbar sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="workspace-topbar-inner">
        <button className="workspace-header-icon lg:hidden" onClick={onMenuClick} aria-label="Open navigation"><Menu size={22} /></button>
        <div className="page-search-context min-w-0"><Breadcrumbs /></div>
        <PageSearch />
        <div className="workspace-center-badge" title={centerName} aria-label={"Current education center: " + centerName}>
          <span className="workspace-center-icon"><Building2 size={19} aria-hidden="true" /></span>
          <span className="workspace-center-name">{centerName}</span>
        </div>
        <ThemeSwitcher />
        <QuickActions />
        <NotificationMenu />
        <UserMenu />
      </div>
    </header>
  );
}
