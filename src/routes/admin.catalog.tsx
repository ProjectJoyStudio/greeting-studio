import { Outlet, createFileRoute } from "@tanstack/react-router";

import { catalogSearch } from "@/lib/admin/catalog-mgmt/paging";
import { CatalogMgmtProvider } from "@/lib/admin/catalog-mgmt/store";
import { CatalogShell } from "@/components/admin/catalog-mgmt/CatalogShell";

export const Route = createFileRoute("/admin/catalog")({
  validateSearch: catalogSearch,
  head: () => ({ meta: [{ title: "Catalog Administration — Project Joy" }, { name: "description", content: "Manage Project Joy greeting backgrounds, variants and translations." }, { property: "og:title", content: "Catalog Administration — Project Joy" }, { property: "og:description", content: "Manage greeting backgrounds, variants and translations." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: CatalogLayout,
});

function CatalogLayout() {
  return (
    <CatalogMgmtProvider>
      <CatalogShell>
        <Outlet />
      </CatalogShell>
    </CatalogMgmtProvider>
  );
}
