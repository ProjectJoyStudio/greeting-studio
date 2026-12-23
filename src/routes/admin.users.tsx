import { createFileRoute } from "@tanstack/react-router";
import { UsersPage } from "@/components/admin/users/UsersPage";
import { CUSTOMER_STATUS_FILTERS, type CustomerStatusFilter } from "@/lib/admin/customers";

export const Route = createFileRoute("/admin/users")({
  ssr: false,
  validateSearch: (s: Record<string, unknown>): { q?: string; status?: Exclude<CustomerStatusFilter, "all">; page?: number } => {
    const page = Math.floor(Number(s["page"]));
    const status = CUSTOMER_STATUS_FILTERS.find(v => v !== "all" && v === s["status"]);
    return {
      ...(typeof s["q"] === "string" && s["q"].trim() ? { q: s["q"].trim().slice(0, 254) } : {}),
      ...(status && status !== "all" ? { status } : {}),
      ...(Number.isFinite(page) && page > 1 && page <= 1_000_000 ? { page } : {}),
    };
  },
  head: () => ({ meta: [
    { title: "Customers — Project Joy Admin" },
    { name: "description", content: "Registered customer accounts of Project Joy." },
    { property: "og:title", content: "Customers — Project Joy Admin" },
    { property: "og:description", content: "Registered customer accounts of Project Joy." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
    { name: "robots", content: "noindex, nofollow" },
  ] }),
  component: UsersPage,
});
