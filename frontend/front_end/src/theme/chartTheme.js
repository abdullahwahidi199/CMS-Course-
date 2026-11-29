import { Chart } from "chart.js";

function palette() {
  const dark = document.documentElement.dataset.theme === "dark" && !window.matchMedia("print").matches;
  return dark
    ? { text: "#a8b7ca", grid: "#263448", surface: "#0c1421", ink: "#edf2f8" }
    : { text: "#64748b", grid: "#edf1f6", surface: "#0f172a", ink: "#ffffff" };
}

// Keep canvas text and grid lines in sync without changing dataset colors.
Chart.register({
  id: "applicationTheme",
  beforeUpdate(chart) {
    const colors = palette();
    const options = chart.options;
    options.color = colors.text;
    for (const scale of Object.values(options.scales || {})) {
      if (scale.ticks) scale.ticks.color = colors.text;
      if (scale.grid) scale.grid.color = colors.grid;
      if (scale.title) scale.title.color = colors.text;
    }
    const plugins = options.plugins;
    if (plugins?.legend?.labels) plugins.legend.labels.color = colors.text;
    if (plugins?.title) plugins.title.color = colors.text;
    if (plugins?.tooltip) {
      plugins.tooltip.backgroundColor = colors.surface;
      plugins.tooltip.titleColor = colors.ink;
      plugins.tooltip.bodyColor = colors.ink;
      plugins.tooltip.borderColor = colors.grid;
      plugins.tooltip.borderWidth = 1;
    }
  },
});

export function refreshChartTheme() {
  const colors = palette();
  Chart.defaults.color = colors.text;
  Chart.defaults.borderColor = colors.grid;
  for (const chart of Object.values(Chart.instances)) chart.update("none");
}
