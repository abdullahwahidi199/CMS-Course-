import { BarChart3, Boxes, PackagePlus, ReceiptText, ShoppingCart, User } from "lucide-react";
import { navigationModules } from "../navigationConfig";
import { createPageIndex } from "./pageSearchUtils";

const metadata = {
  "Finance Report": { description: "Income, spending, net remaining, and expense categories in one place.", keywords: ["finance", "financial overview", "earned", "spent", "profit", "loss", "balance", "net", "income", "expenses"], priority: 96, group: "Finance" },
  Dashboard: { description: "Daily activity and an overview of your workspace.", keywords: ["home", "overview", "analytics", "summary"], priority: 100, group: "Main" },
  Admission: { description: "Register a student and start their enrollment.", keywords: ["admissions", "admit", "enroll", "enrolment", "new student", "add student"], group: "People" },
  Students: { description: "Student profiles, enrollment and contact information.", keywords: ["student", "pupils", "learners", "enrollment"], priority: 95, group: "People" },
  Teachers: { description: "Teacher profiles and teaching staff.", keywords: ["teacher", "instructors", "faculty", "tutors"], group: "People" },
  Staff: { description: "Manage staff profiles and employment details.", keywords: ["employees", "personnel", "hr", "other staff"], group: "People" },
  Courses: { description: "Course catalog, programs and academic details.", keywords: ["course", "program", "subjects", "curriculum"], group: "Academic" },
  Batches: { description: "Classes, batches, schedules and assigned teachers.", keywords: ["classes", "class", "batch", "sections", "groups"], priority: 70, group: "Academic" },
  Attendance: { description: "Open class registers and review or mark attendance.", keywords: ["attendence", "register", "roll call", "present", "absent", "take attendance"], priority: 94, group: "Academic" },
  Assessments: { description: "Assessments, scores and academic performance.", keywords: ["assessment", "tests", "marks", "grades", "results", "evaluation"], group: "Academic" },
  Timetable: { description: "Class times and the teaching schedule.", keywords: ["schedule", "calendar", "class times", "time table"], group: "Academic" },
  Rooms: { description: "Classrooms and room assignments.", keywords: ["classroom", "classrooms", "room"], group: "Academic" },
  Billing: { description: "Student fees, invoices, payments and balances.", keywords: ["fees", "fee", "finance", "invoice", "invoices", "payments", "tuition", "student fees", "billing"], priority: 90, group: "Finance" },
  Expenses: { description: "Record and manage center expenses.", keywords: ["expense", "spending", "costs", "purchases"], group: "Finance" },
  "Expense History": { description: "Review previously recorded expenses.", keywords: ["past expenses", "expense records", "spending history"], group: "Finance" },
  Receipt: { description: "Review fee payment receipts.", keywords: ["receipts", "reciept", "print receipt", "payment receipt"], group: "Finance" },
  Stationery: { description: "Stationery products, sales and stock overview.", keywords: ["stationary", "inventory", "school supplies", "shop", "store"], priority: 85, group: "Stationery" },
  Reports: { description: "Academic, financial and inventory reports.", keywords: ["report", "analytics", "statistics", "exports"], group: "Reports" },
  "Salaries Report": { description: "Salary totals, fixed pay, teacher shares, payments and outstanding balances.", keywords: ["salary report", "salaries", "payroll report", "wages", "employee earnings"], group: "Reports" },
  Users: { description: "User accounts and system access.", keywords: ["user", "accounts", "logins", "access"], group: "Administration" },
  "Roles & Permissions": { description: "Manage roles and access permissions.", keywords: ["role", "permissions", "rbac", "security", "access control"], group: "Administration" },
  Notifications: { description: "Alerts, reminders and notifications.", keywords: ["alerts", "reminders", "messages"], group: "Account" },
  "Online Page": { description: "Manage the center's public website and content.", keywords: ["website", "public site", "online", "news", "publish", "public page"], group: "Administration" },
  Documentation: { description: "Guides and instructions for using the system.", keywords: ["help", "guide", "manual", "support", "instructions", "docs"], priority: 75, group: "Administration" },
  Settings: { description: "Account, appearance and workspace preferences.", keywords: ["preferences", "appearance", "dark mode", "theme", "password", "account settings"], priority: 78, group: "Account" },
  "My Profile": { description: "Your profile and contact information.", keywords: ["profile", "about me", "my account", "personal details"], group: "Account" },
  "My Classes": { description: "Your assigned classes and teaching groups.", keywords: ["batches", "classes", "batch", "class", "teaching"], priority: 90, group: "Academic" },
  "My Students": { description: "Students in your assigned classes.", keywords: ["students", "student", "pupils", "learners"], priority: 85, group: "People" },
  "My Courses": { description: "Your enrolled courses and learning programs.", keywords: ["courses", "classes", "programs", "enrollment"], priority: 90, group: "Academic" },
  Marks: { description: "Student marks, scores and results.", keywords: ["grades", "results", "scores", "marks"], group: "Academic" },
  "Marks & Results": { description: "Your marks, grades and assessment results.", keywords: ["marks", "grades", "results", "scores"], group: "Academic" },
  "Fees & Payments": { description: "Your fee invoices, payments and balance.", keywords: ["fees", "billing", "finance", "tuition", "invoice", "payments"], priority: 85, group: "Finance" },
  Exams: { description: "Exams and examination schedules.", keywords: ["exam", "tests", "examinations"], group: "Academic" },
  Assignments: { description: "Assignments, homework and submissions.", keywords: ["assignment", "homework", "tasks", "submissions"], group: "Academic" },
  Announcements: { description: "Center and class announcements.", keywords: ["news", "updates", "notices", "messages"], group: "Main" },
};

const stationeryPages = [
  { label: "Products", path: "products", icon: Boxes, description: "Stationery inventory, product prices and barcodes.", keywords: ["stationery products", "stationary products", "items", "catalog", "sku", "barcode"] },
  { label: "Stock movements", path: "stock", icon: PackagePlus, description: "Receive stock, adjust quantities and review stock movements.", keywords: ["stock", "stock in", "stock out", "reorder", "adjust inventory"] },
  { label: "Point of sale", path: "pos", icon: ShoppingCart, description: "Sell stationery, build a cart and complete checkout.", keywords: ["pos", "point of sale", "cashier", "cash register", "sell", "new sale", "stationery pos", "stationary pos"], priority: 88 },
  { label: "Sales receipts", path: "sales", icon: ReceiptText, description: "Find stationery sales and reprint receipts.", keywords: ["sales", "stationery sales", "receipts", "reprint", "sale history"] },
  { label: "Stationery reports", path: "reports", icon: BarChart3, description: "Stationery revenue, inventory value and top sellers.", keywords: ["stationery analytics", "stock reports", "best sellers"] },
];

export function buildSearchPages(navigation, can, portal = "admin") {
  const decorate = (items, inheritedGroup) => items.map((item) => {
    const details = metadata[item.label] || (item.label.endsWith(" Report") ? { description: `Review ${item.label.replace(/ Report$/, "").toLowerCase()} summaries and export reports.`, keywords: ["export", "statistics"] } : {});
    return { ...details, ...item, group: item.group || inheritedGroup || details.group, children: item.children ? decorate(item.children, item.label) : undefined };
  });
  const source = decorate(navigation || navigationModules);
  if (portal === "admin") {
    source.push(...stationeryPages.map((page) => ({ ...page, path: `/admin/dashboard/stationery/${page.path}`, group: "Stationery", permission: "stationery.view" })));
    source.push({ label: "My profile", path: "/admin/dashboard/about-me", icon: User, permission: "dashboard.view", group: "Account", description: "Your account profile and personal information.", keywords: ["about me", "profile", "my account"] });
  }
  return createPageIndex(source, can);
}
