import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { BRAND } from "../../brand";

const portals = [
  ["/admin/dashboard", "Admin Portal"],
  ["/teacher/dashboard", "Teacher Portal"],
  ["/student/dashboard", "Student Portal"],
  ["/super-admin/dashboard", "Super Admin"],
];
const systemPages = { "/": "Sign in", "/auth/reset-password": "Reset password", "/access-denied": "Access denied", "/subscription-expired": "Subscription expired" };

export default function BrandMetadata() {
  const { pathname } = useLocation();
  useEffect(() => {
    const page = systemPages[pathname] || portals.find(([prefix]) => pathname === prefix || pathname.startsWith(prefix + "/"))?.[1];
    // Public institution pages own their page title and SEO metadata.
    if (!page) return;
    document.title = `${page} | ${BRAND.name}`;
    const description = document.querySelector('meta[name="description"]');
    if (description) description.setAttribute("content", BRAND.description);
  }, [pathname]);
  return null;
}
