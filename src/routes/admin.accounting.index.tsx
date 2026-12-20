import { createFileRoute } from "@tanstack/react-router";
import { AccountingHome } from "@/components/admin/accounting/home";
import { accountingHead } from "@/lib/accounting/model";

// Accounting. Opening the page proves nothing: every read and every change is authorized on the
// server (the Super Admin always; anyone else only with an individual grant).
export const Route = createFileRoute("/admin/accounting/")({
  head: () => accountingHead("Accounting"),
  component: AccountingHome,
});
