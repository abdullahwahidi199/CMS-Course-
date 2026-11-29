export function createAnalyticsChartOptions() {
  return {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    datasets: {
      bar: {
        maxBarThickness: 18,
        barPercentage: 0.6,
        categoryPercentage: 0.65,
        borderRadius: 4,
        borderWidth: 0,
      },
      line: {
        borderWidth: 2,
        tension: 0.3,
        pointRadius: 2,
        pointHoverRadius: 4,
        pointHitRadius: 8,
      },
    },
    plugins: {
      datalabels: { display: false },
      legend: {
        position: "bottom",
        labels: {
          color: "#64748b",
          usePointStyle: true,
          pointStyle: "circle",
          boxWidth: 8,
          boxHeight: 8,
          padding: 14,
          font: { size: 11 },
        },
      },
      tooltip: {
        backgroundColor: "#0f172a",
        padding: 10,
        cornerRadius: 8,
      },
    },
    scales: {
      x: {
        border: { display: false },
        grid: { display: false },
        ticks: {
          color: "#64748b",
          maxRotation: 0,
          autoSkip: true,
          maxTicksLimit: 8,
          font: { size: 11 },
        },
      },
      y: {
        beginAtZero: true,
        border: { display: false },
        grid: { color: "#f1f5f9" },
        ticks: {
          color: "#64748b",
          maxTicksLimit: 5,
          font: { size: 11 },
        },
      },
    },
  };
}
