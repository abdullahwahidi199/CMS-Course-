import { useContext, useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { AuthContext } from "../AuthProvider";
import instance from "../api/axiosInstance";
import { firstAccessibleTeacherPath } from "../routes/appRoutes";
import { parseDate } from "../utils/calendar";

export default function ProtectedRoute({ children, roles, permission, requiredPermissions }) {
  const { user, initializing, can, sessionError, hydrate, logout } = useContext(AuthContext);
  const [loading, setLoading] = useState(true);
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    const checkSubscription = async () => {
      if (initializing) return;
      try {
        if (!user || user.role_slug === "super-admin" || user.role_slug === "super_admin") {
          setLoading(false);
          return;
        }
        const response = await instance.get("/get-tenant/");
        const expiryDate = response.data.subscription_expiry;
        if (expiryDate) {
          const calendarType = response.data.calendar_type || response.data.calendar_settings?.default_calendar || "gregorian";
          const gregorianExpiry = parseDate(expiryDate, calendarType);
          const today = new Date();
          today.setHours(0, 0, 0, 0);
          if (gregorianExpiry && new Date(gregorianExpiry) < today) setExpired(true);
          else setExpired(false);
        }
      } finally {
        setLoading(false);
      }
    };
    checkSubscription();
  }, [initializing, user]);

  if (initializing) return <div className="p-6 text-sm text-gray-500">Restoring session...</div>;
  if (!user && sessionError) return <div role="alert" className="m-4 max-w-lg space-y-4 rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950"><p>{sessionError}</p><div className="flex gap-3"><button type="button" onClick={hydrate} className="rounded-lg bg-cyan-700 px-4 py-2 font-medium text-white">Try again</button><button type="button" onClick={logout} className="rounded-lg border border-amber-300 px-4 py-2">Sign out</button></div></div>;
  if (!user) return <Navigate to="/" replace />;
  if (roles && !roles.includes(user.role_slug)) return <Navigate to="/access-denied" replace />;
  if ((permission && !can(permission)) || (requiredPermissions && !requiredPermissions.every(can))) {
    const roleSlug = user.role_slug || user.role_details?.slug;
    if (roleSlug === "teacher") return <Navigate to={firstAccessibleTeacherPath(user.permissions || [])} replace />;
    return <Navigate to="/access-denied" replace />;
  }
  if (loading && user.role_slug !== "super-admin" && user.role_slug !== "super_admin") return <div className="p-6 text-sm text-gray-500">Loading...</div>;
  if (expired) return <Navigate to="/subscription-expired" replace />;

  return children;
}
