const fieldLabels = {
  password: "Password", username: "Username", email: "Email", email_address: "Email",
};
const generalKeys = new Set(["detail", "non_field_errors", "__all__", "error", "message"]);
const metadataKeys = new Set(["code", "status", "status_code"]);

function labelFor(key) {
  return fieldLabels[key] || key.replaceAll("_", " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^\w/, (letter) => letter.toUpperCase());
}

function isHtmlResponse(value) {
  return typeof value === "string" && /^\s*(?:<!doctype\s+html\b|<html\b)/i.test(value);
}

function flattenError(value, prefix = "") {
  if (value === null || value === undefined || value === "") return [];
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return [];
    if (/^[{[]/.test(trimmed)) {
      try { return flattenError(JSON.parse(trimmed), prefix); } catch { /* Plain text, not JSON. */ }
    }
    return [prefix ? prefix + ": " + trimmed : trimmed];
  }
  if (Array.isArray(value)) return value.flatMap((item) => flattenError(item, prefix));
  if (value instanceof Error) return flattenError(value.message, prefix);
  if (typeof value === "object") {
    return Object.entries(value).filter(([key, child]) => !(metadataKeys.has(key) && typeof child !== "object" && ("detail" in value || "message" in value)))
      .flatMap(([key, child]) => flattenError(child, generalKeys.has(key) ? prefix : [prefix, labelFor(key)].filter(Boolean).join(" / ")));
  }
  return [prefix ? prefix + ": " + String(value) : String(value)];
}

export function getApiErrorMessages(error) {
  const data = error?.response?.data ?? error;
  if (isHtmlResponse(data)) return ["The server could not complete this request. Please try again."];
  return [...new Set(flattenError(data))];
}

export function formatApiError(error, fallback = "Request failed.") {
  if (isHtmlResponse(error?.response?.data ?? error)) return fallback;
  return getApiErrorMessages(error).join(" ") || fallback;
}
