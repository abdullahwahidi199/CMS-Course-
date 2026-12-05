import instance from "../../api/axiosInstance";

export async function allRows(endpoint, params = {}, signal) {
  let response = await instance.get(endpoint, { params, signal });
  if (Array.isArray(response.data)) return response.data;
  const rows = [...(response.data.results || [])];
  while (response.data.next) {
    response = await instance.get(response.data.next, { signal });
    rows.push(...(response.data.results || []));
  }
  return rows;
}

export async function loadWorkspace(section, filters, signal) {
  const jobs = [
    ["profiles", () => allRows("/v1/salary-profiles/", {}, signal)],
    ["options", async () => (await instance.get("/v1/salary-profiles/workspace-options/", { signal })).data],
  ];
  const endpoints = {
    monthly: ["records", "/v1/payroll/"], payments: ["payments", "/v1/salary-payments/"],
    advances: ["advances", "/v1/salary-advances/"], adjustments: ["adjustments", "/v1/payroll-adjustments/"],
    collections: ["collections", "/v1/payroll-collections/"],
  };
  if (endpoints[section]) {
    const [key, endpoint] = endpoints[section];
    jobs.push([key, () => allRows(endpoint, filters, signal)]);
  }
  if (section === "overview" || section === "reports") {
    const endpoint = section === "overview" ? "/v1/payroll/overview/" : "/v1/payroll-reports/";
    jobs.push(["report", async () => (await instance.get(endpoint, { params: filters, signal })).data]);
  }
  const results = await Promise.all(jobs.map(async ([key, job]) => [key, await job()]));
  return Object.fromEntries(results);
}

export async function printSalary(record) {
  const preview = window.open("", "_blank");
  if (!preview) throw new Error("Allow a new window to print the salary statement.");
  preview.document.title = "Loading salary statement";
  preview.document.body.textContent = "Preparing salary statement…";
  try {
    const { data } = await instance.get("/v1/payroll/" + record.id + "/receipt/", { responseType: "text" });
    preview.document.open();
    preview.document.write(data);
    preview.document.close();
    preview.opener = null;
  } catch (error) {
    preview.close();
    throw error;
  }
}

export async function downloadReport(filters, dataset) {
  const response = await instance.get("/v1/payroll-reports/", {
    params: { ...filters, export: "csv", dataset }, responseType: "blob",
  });
  const url = URL.createObjectURL(response.data);
  const link = document.createElement("a");
  link.href = url;
  link.download = "payroll-" + dataset + ".csv";
  link.click();
  URL.revokeObjectURL(url);
}
