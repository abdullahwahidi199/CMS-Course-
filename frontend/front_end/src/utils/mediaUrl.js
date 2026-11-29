import { apiOrigin } from "../api/config.js";

export function mediaUrl(path) {
  if (!path || (typeof File !== "undefined" && path instanceof File) || typeof path !== "string") return "";
  if (/^https?:\/\//i.test(path)) return path;
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${apiOrigin()}${normalizedPath}`;
}
