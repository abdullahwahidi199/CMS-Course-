import {
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip,
} from "chart.js";
import { Bar, Line } from "react-chartjs-2";
import PageHeader from "../shared/PageHeader";
import DashboardOverview, { DashboardOverviewSkeleton } from "./dashboard/DashboardOverview";
import Can from "../shared/Can";
import { createAnalyticsChartOptions } from "../shared/chartOptions";
import { useApiResource } from "../../hooks/useApiResource";

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  Tooltip,
  Legend,
);

function money(value) {
  return Number(value || 0).toLocaleString(undefined, {
    maximumFractionDigits: 2,
  });
}

function Panel({ title, children, chart = false }) {
  return (
    <section className="min-w-0 rounded-xl border border-slate-200/80 bg-white p-3.5 shadow-sm">
      <h2 className="mb-3 text-sm font-semibold text-slate-900">{title}</h2>
      {chart ? <div className="relative h-56 w-full sm:h-64">{children}</div> : children}
    </section>
  );
}

function List({ rows, empty, render }) {
  if (!rows?.length) return <p className="text-sm text-gray-500">{empty}</p>;
  return <div className="divide-y divide-gray-100">{rows.map(render)}</div>;
}

export default function EnterpriseDashboard() {
  const { data, loading, error } = useApiResource("/v1/dashboards/admin/");
  const revenue = data?.monthly_revenue || [];
  const attendance = data?.attendance_trend || [];
  const fees = data?.fee_collection || [];
  const assessments = data?.assessment_performance || [];
  const inventory = data?.inventory_movement || [];

  const revenueChart = {
    labels: revenue.map((row) => `M${row.payment_date__month}`),
    datasets: [
      {
        label: "Revenue",
        data: revenue.map((row) => Number(row.total || 0)),
        borderColor: "#0369a1",
        backgroundColor: "#38bdf8",
      },
    ],
  };

  const attendanceChart = {
    labels: attendance.map((row) => row.date),
    datasets: [
      {
        label: "Present",
        data: attendance.map((row) => row.present),
        borderColor: "#047857",
        backgroundColor: "#34d399",
      },
      {
        label: "Absent",
        data: attendance.map((row) => row.absent),
        borderColor: "#b91c1c",
        backgroundColor: "#f87171",
      },
    ],
  };

  const feeChart = {
    labels: fees.map((row) => `M${row.month}`),
    datasets: [
      {
        label: "Collected",
        data: fees.map((row) => Number(row.collected || 0)),
        backgroundColor: "#059669",
      },
      {
        label: "Outstanding",
        data: fees.map((row) => Number(row.outstanding || 0)),
        backgroundColor: "#f97316",
      },
    ],
  };

  const assessmentChart = {
    labels: assessments.map((row) => row.assessment__title),
    datasets: [
      {
        label: "Average %",
        data: assessments.map((row) => Number(row.avg_percentage || 0)),
        backgroundColor: "#8b5cf6",
      },
    ],
  };

  const inventoryChart = {
    labels: inventory.map((row) => row.transaction_type),
    datasets: [
      {
        label: "Quantity",
        data: inventory.map((row) => Number(row.total || 0)),
        backgroundColor: "#0f766e",
      },
    ],
  };

  if (loading) return <DashboardOverviewSkeleton />;
  if (error)
    return (
      <div className="rounded-md bg-red-50 p-4 text-sm text-red-700">
        {error}
      </div>
    );

  return (
    <div className="enterprise-dashboard">
      <PageHeader title="Admin Dashboard" />
      <DashboardOverview data={data || {}} />

      <div className="grid gap-4 xl:grid-cols-2">
        <Can permission="fees.view">
          <Panel title="Monthly Revenue" chart>
            <Bar data={revenueChart} options={createAnalyticsChartOptions()} />
          </Panel>
        </Can>
        <Can permission="attendance.view">
          <Panel title="Attendance Trend" chart>
            <Line data={attendanceChart} options={createAnalyticsChartOptions()} />
          </Panel>
        </Can>
        <Can permission="fees.view">
          <Panel title="Fee Collection" chart>
            <Bar data={feeChart} options={createAnalyticsChartOptions()} />
          </Panel>
        </Can>
        <Can permission="assessments.view">
          <Panel title="Assessment Performance" chart>
            <Bar data={assessmentChart} options={createAnalyticsChartOptions()} />
          </Panel>
        </Can>
        <Can permission="inventory.view">
          <Panel title="Inventory Movement" chart>
            <Bar data={inventoryChart} options={createAnalyticsChartOptions()} />
          </Panel>
        </Can>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Can permission="fees.view">
          <Panel title="Recent Payments">
            <List
              rows={data?.recent_payments}
              empty="No payments yet."
              render={(row) => (
                <div key={row.receipt_number} className="py-2 text-sm">
                  <span className="font-medium">
                    {row.invoice__student__name}
                  </span>
                  <span className="float-right">{money(row.amount_paid)}</span>
                </div>
              )}
            />
          </Panel>
        </Can>
        <Can permission="students.view">
          <Panel title="Recent Admissions">
            <List
              rows={data?.recent_admissions}
              empty="No recent admissions."
              render={(row) => (
                <div key={row.id} className="py-2 text-sm">
                  <span className="font-medium">{row.name}</span>
                  <span className="float-right text-gray-500">
                    {row.role_number}
                  </span>
                </div>
              )}
            />
          </Panel>
        </Can>
        <Can permission="notifications.view">
          <Panel title="Notifications">
            <List
              rows={data?.notifications}
              empty="No notifications."
              render={(row) => (
                <div
                  key={`${row.title}-${row.created_at}`}
                  className="py-2 text-sm"
                >
                  <div className="font-medium">{row.title}</div>
                  <div className="text-gray-500">{row.message}</div>
                </div>
              )}
            />
          </Panel>
        </Can>
      </div>
    </div>
  );
}
