import { useEffect } from "react";
import { useToast } from "../../hooks/useToast";
import { getApiErrorMessages } from "../../utils/apiErrors";
import "./form-validation.css";

// Errors stay visible so people can read and correct them at their own pace.
export default function ToastMessage({ message, type = "success", eventKey }) {
  const { notify } = useToast();
  useEffect(() => {
    if (message && type !== "error") notify(message, type);
  }, [message, type, eventKey, notify]);
  if (!message || type !== "error") return null;
  const messages = getApiErrorMessages(message);
  if (!messages.length) return null;
  return <div className="form-validation-errors" role="alert">
    <ul>{messages.map((text, index) => <li key={index}>{text}</li>)}</ul>
  </div>;
}
