import { useContext, useEffect, useId, useRef, useState } from "react";
import { AlertCircle, ArrowUpRight, BarChart3, BookOpen, CalendarCheck, CalendarDays, CheckCircle2, ChevronDown, ChevronRight, ClipboardCheck, Package, ShoppingCart, UserPlus, Users, WalletCards } from "lucide-react";
import { Link } from "react-router-dom";
import { AuthContext } from "../../../AuthProvider";
import "./dashboard-overview.css";

const rootPath = "/admin/dashboard";
const amountFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const countFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

function numeric(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function displayValue(value, format = "count") {
  const number = numeric(value);
  if (number === null) return "\u2014";
  if (format === "percent") return `${amountFormat.format(number)}%`;
  return (format === "money" ? amountFormat : countFormat).format(number);
}

function dashboardActions(can) {
  return [
    can("students.create") ? { label: "New admission", path: "addmission", icon: UserPlus } : can("students.view") ? { label: "Students", path: "students", icon: Users } : null,
    can("attendance.view") ? { label: can("attendance.create") ? "Take attendance" : "Attendance", path: "attendence", icon: CalendarCheck } : null,
    can("fees.view") ? { label: can("fees.collect_payment") ? "Collect fee" : "Billing", path: "billing", icon: WalletCards } : null,
    can("stationery.view") ? { label: "Point of sale", path: "stationery/pos", icon: ShoppingCart } : null,
    can("assessments.view") ? { label: "Assessments", path: "assessments", icon: ClipboardCheck } : null,
    can("reports.view") ? { label: "Reports", path: "reports", icon: BarChart3 } : null,
    can("users.view") && can("users.create") ? { label: "New user", path: "users", icon: UserPlus } : null,
  ].filter(Boolean);
}

function DashboardActions({ actions }) {
  const [open, setOpen] = useState(false);
  const menu = useRef(null);
  const trigger = useRef(null);
  const menuId = useId();
  useEffect(() => {
    if (!open) return;
    const outside = (event) => {
      if (!menu.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event) => {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  if (!actions.length) return null;
  return (
    <nav className="dashboard-actionbar" aria-label="Dashboard quick actions">
      <span className="dashboard-actionbar-label">Quick actions</span>
      <div className="dashboard-actionbar-items">
        {actions.slice(0, 3).map((action, index) => {
          const Icon = action.icon;
          return <Link key={action.path} to={`${rootPath}/${action.path}`} className={`dashboard-action ${index === 0 ? "dashboard-action-primary" : ""}`}><Icon size={14} aria-hidden="true" />{action.label}</Link>;
        })}
        {actions.length > 3 && (
          <div className="dashboard-more-actions" ref={menu}>
            <button type="button" className="dashboard-action" ref={trigger} aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => setOpen((value) => !value)}>More<ChevronDown size={13} aria-hidden="true" /></button>
            {open && <div className="dashboard-action-menu" id={menuId} aria-label="More dashboard actions">
              {actions.slice(3).map((action) => {
                const Icon = action.icon;
                return <Link key={action.path} to={`${rootPath}/${action.path}`} onClick={() => setOpen(false)}><Icon size={14} aria-hidden="true" />{action.label}</Link>;
              })}
            </div>}
          </div>
        )}
      </div>
    </nav>
  );
}

function CenterOverview({ groups, reportsAvailable }) {
  const headingId = useId();
  const pairedTop = groups[0]?.label === "People" && groups[1]?.label === "Academics";
  return (
    <section className="center-overview" aria-labelledby={headingId}>
      <div className="dashboard-section-heading center-overview-heading">
        <div><h2 id={headingId}>Center overview</h2><p>People, academics and operations.</p></div>
        {reportsAvailable && <Link className="center-overview-reports" to={`${rootPath}/reports`}>Reports<ArrowUpRight size={13} aria-hidden="true" /></Link>}
      </div>
      {groups.length ? (
        <div className="center-overview-groups" data-group-count={groups.length} data-paired-top={pairedTop}>
          {groups.map((group) => {
            const Icon = group.icon;
            const monthlyMetric = group.metrics.find((metric) => metric.format === "percent");
            const monthlyRate = numeric(monthlyMetric?.value);
            return (
              <section className="center-overview-row" key={group.label} aria-label={group.label} data-section={group.label.toLowerCase()}>
                <h3><span className="center-overview-group-icon"><Icon size={14} aria-hidden="true" /></span>{group.label}</h3>
                <dl className="center-overview-metrics">
                  {group.metrics.map((metric) => {
                    const value = displayValue(metric.value, metric.format);
                    return (
                      <div className="center-overview-metric" key={metric.label} data-emphasis={metric.label === "Students"}>
                        <dt>{metric.label}</dt>
                        <dd className={metric.tone && numeric(metric.value) > 0 ? `is-${metric.tone}` : undefined}>
                          {metric.path ? (
                            <Link to={`${rootPath}/${metric.path}`} aria-label={`View ${metric.label.toLowerCase()}: ${value}`}>
                              <span>{value}</span><ArrowUpRight size={11} aria-hidden="true" />
                            </Link>
                          ) : <span>{value}</span>}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
                {monthlyMetric && monthlyRate !== null && (
                  <div className="center-overview-progress" aria-hidden="true">
                    <span style={{ width: `${Math.max(0, Math.min(100, monthlyRate))}%` }} />
                  </div>
                )}
              </section>
            );
          })}
        </div>
      ) : <div className="dashboard-overview-empty"><p>No overview figures are available for your current access.</p></div>}
    </section>
  );
}

function AttentionItem({ icon, title, value, detail, path, tone = "notice" }) {
  const Icon = icon;
  const content = <>
    <span className={`dashboard-attention-icon is-${tone}`}><Icon size={16} aria-hidden="true" /></span>
    <span className="dashboard-attention-copy"><span><strong>{title}</strong><b className={`is-${tone}`}>{value}</b></span><small>{detail}</small></span>
    {path && <ChevronRight size={14} className="dashboard-attention-arrow" aria-hidden="true" />}
  </>;
  return <li>{path ? <Link className="dashboard-attention-item" to={`${rootPath}/${path}`}>{content}</Link> : <div className="dashboard-attention-item">{content}</div>}</li>;
}

function NeedsAttention({ cards, data, can, stockPath }) {
  const headingId = useId();
  const stock = data.low_stock || [];
  const exams = [...(data.upcoming_exams || [])].sort((a, b) => String(a.assessment_date || "").localeCompare(String(b.assessment_date || "")));
  const overdue = can("fees.view") && numeric(cards.overdue_fees) > 0;
  const lowStock = can("inventory.view") && numeric(cards.low_stock_items ?? cards.inventory_alerts ?? stock.length) > 0;
  const upcoming = can("assessments.view") && numeric(cards.upcoming_exams ?? exams.length) > 0;
  const alertCount = [overdue, lowStock, upcoming].filter(Boolean).length;
  const stockCount = cards.low_stock_items ?? cards.inventory_alerts ?? stock.length;
  const examCount = cards.upcoming_exams ?? exams.length;
  const firstExam = exams[0];
  const stockNames = stock.slice(0, 2).map((item) => item.item_name).filter(Boolean).join(", ");
  return (
    <section className="dashboard-attention" aria-labelledby={headingId}>
      <div className="dashboard-section-heading">
        <div><h2 id={headingId}>Needs attention</h2><p>Follow up on what matters next.</p></div>
        {alertCount > 0 && <span className="dashboard-attention-count" aria-label={`${alertCount} alert categories`}>{alertCount}</span>}
      </div>
      {alertCount ? <ul className="dashboard-attention-list">
        {overdue && <AttentionItem icon={AlertCircle} title="Overdue fees" value={displayValue(cards.overdue_fees, "money")} detail="Review invoices with an overdue balance." path="billing" tone="danger" />}
        {lowStock && <AttentionItem icon={Package} title="Low stock" value={`${displayValue(stockCount)} ${Number(stockCount) === 1 ? "item" : "items"}`} detail={stockNames || "Check items that need replenishing."} path={stockPath} tone="warning" />}
        {upcoming && <AttentionItem icon={CalendarDays} title="Upcoming exams" value={displayValue(examCount)} detail={firstExam ? [firstExam.title, firstExam.assessment_date].filter(Boolean).join(" \u00b7 ") : "Review the upcoming assessment schedule."} path="assessments" />}
      </ul> : <div className="dashboard-attention-empty"><CheckCircle2 size={25} aria-hidden="true" /><strong>No current alerts</strong><p>Continue with a quick action or review your center overview.</p></div>}
    </section>
  );
}

export function DashboardOverviewSkeleton() {
  return <div className="enterprise-dashboard dashboard-loading" role="status" aria-busy="true">
    <span className="sr-only">Loading dashboard</span>
    <div className="dashboard-loading-toolbar" />
    <div className="center-overview">
      <div className="dashboard-loading-heading" />
      {Array.from({ length: 5 }, (_, index) => <div className="dashboard-loading-row" key={index}><i /><span /><span /><span /></div>)}
    </div>
  </div>;
}

export default function DashboardOverview({ data }) {
  const { can } = useContext(AuthContext);
  const cards = data.cards || {};
  const stockPath = can("stationery.view") ? "stationery/products" : can("reports.view") ? "reports/inventory" : undefined;
  const groups = [
    { label: "People", icon: Users, metrics: [
      { label: "Students", value: cards.students, path: "students", permission: "students.view" },
      { label: "Teachers", value: cards.teachers, path: "teachers", permission: "teachers.view" },
      { label: "Staff", value: cards.staff, path: "staff", permission: "staff.view" },
    ] },
    { label: "Academics", icon: BookOpen, metrics: [
      { label: "Courses", value: cards.courses, path: "courses", permission: "courses.view" },
      { label: "Batches", value: cards.batches ?? cards.classes, path: "classes", permission: "batches.view" },
      { label: "Assessments", value: cards.assessments, path: "assessments", permission: "assessments.view" },
      { label: "Upcoming exams", value: cards.upcoming_exams, path: "assessments", permission: "assessments.view" },
    ] },
    { label: "Attendance", icon: CalendarCheck, metrics: [
      { label: "Present today", value: cards.todays_attendance, path: "attendence", permission: "attendance.view" },
      { label: "This month", value: cards.monthly_attendance_percentage, format: "percent", path: "attendence", permission: "attendance.view" },
    ] },
    { label: "Finance", icon: WalletCards, metrics: [
      { label: "Collected this month", value: cards.collected_fees, format: "money", path: "billing", permission: "fees.view" },
      { label: "Pending fees", value: cards.pending_fees, format: "money", path: "billing", permission: "fees.view" },
      { label: "Overdue fees", value: cards.overdue_fees, format: "money", path: "billing", permission: "fees.view", tone: "danger" },
    ] },
    { label: "Stationery", icon: Package, metrics: [
      { label: "Sales this month", value: cards.stationery_sales, format: "money", path: "stationery/sales", permission: "stationery.view" },
      { label: "Inventory value", value: cards.inventory_value, format: "money", path: stockPath, permission: "inventory.view" },
      { label: "Low-stock items", value: cards.low_stock_items ?? cards.inventory_alerts, path: stockPath, permission: "inventory.view", tone: "warning" },
    ] },
  ].map((group) => ({ ...group, metrics: group.metrics.filter((metric) => can(metric.permission)) })).filter((group) => group.metrics.length);
  const showAttention = can("fees.view") || can("inventory.view") || can("assessments.view");
  return <>
    <DashboardActions actions={dashboardActions(can)} />
    <div className="dashboard-overview-layout" data-has-attention={showAttention}>
      <CenterOverview groups={groups} reportsAvailable={can("reports.view")} />
      {showAttention && <NeedsAttention cards={cards} data={data} can={can} stockPath={stockPath} />}
    </div>
  </>;
}
