export function resolveApiBaseUrl(value) {
  const candidate = String(value || "").trim() || "/api/";
  if (candidate.includes("\\") || /\s/.test(candidate)) throw new Error("VITE_API_URL must be a root-relative path or an explicit HTTP(S) API URL.");
  if (candidate.startsWith("/") && !candidate.startsWith("//")) {
    if (/[?#]/.test(candidate)) throw new Error("VITE_API_URL cannot include a query or fragment.");
    return `${candidate.replace(/\/+$/, "")}/`;
  }
  let parsed;
  try { parsed = new URL(candidate); } catch { throw new Error("VITE_API_URL must be a root-relative path or an explicit HTTP(S) API URL."); }
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("VITE_API_URL must use HTTP(S) without credentials, query parameters, or fragments.");
  }
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}/`;
}

export const API_BASE_URL = resolveApiBaseUrl(import.meta.env?.VITE_API_URL);

export function apiOrigin(apiBaseUrl = API_BASE_URL) {
  return /^https?:\/\//i.test(apiBaseUrl) ? new URL(apiBaseUrl).origin : "";
}
