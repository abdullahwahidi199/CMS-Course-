import { useState } from "react";
import { mediaUrl } from "../../utils/mediaUrl";

export default function StaffAvatar({ name = "", photo, large = false }) {
  const [failed, setFailed] = useState("");
  const source = typeof photo === "string" && photo.startsWith("blob:") ? photo : mediaUrl(photo);
  const initials = name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join("") || "ST";
  return <span className={`staff-avatar ${large ? "is-large" : ""}`} aria-hidden="true">
    {initials}
    {source && failed !== source && <img src={source} alt="" onError={() => setFailed(source)} />}
  </span>;
}
