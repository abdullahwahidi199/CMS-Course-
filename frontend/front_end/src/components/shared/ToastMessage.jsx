import { useEffect } from "react";
import { useToast } from "../../hooks/useToast";

// Adapts feedback supplied by existing page components to the shared viewport.
export default function ToastMessage({ message, type = "success", eventKey }) {
  const { notify } = useToast();
  useEffect(() => {
    if (message) notify(message, type);
  }, [message, type, eventKey, notify]);
  return null;
}

