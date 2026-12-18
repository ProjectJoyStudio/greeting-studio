// The bell of the admin header for AI content marking expense warnings (order 32). Shown only to
// Admins and the Super Admin (the server decides and answers nobody else), and only while a
// reached threshold is still open; it leads to the expenses page, where warnings are acknowledged.
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Bell } from "lucide-react";
import { loadMarkWarningsFn } from "@/lib/content-marking/admin.functions";
import { useI18n } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/types";
import { cm } from "./i18n";

export function MarkWarningBell({ enabled }: { enabled: boolean }) {
  const { lang } = useI18n();
  const load = useServerFn(loadMarkWarningsFn);
  const { data } = useQuery({
    queryKey: ["content-marking-admin", "warnings", "bell"],
    queryFn: () => load(),
    enabled,
    staleTime: 60_000,
    // Looked at again every five minutes, only while the admin page is open and visible.
    refetchInterval: 5 * 60_000,
    refetchIntervalInBackground: false,
    retry: false,
  });
  const open = data?.ok ? data.data.open : 0;
  if (!enabled || open === 0) return null;
  const label = `${cm(lang as Lang, "warn_bell")}: ${open}`;
  return (
    <Link to="/admin/content-marking/expenses" className="relative text-amber-600 hover:text-amber-700" aria-label={label} title={label}>
      <Bell className="h-5 w-5" />
      <span className="absolute -right-1.5 -top-1.5 min-w-4 rounded-full bg-amber-500 px-1 text-center text-[10px] font-semibold leading-4 text-white">{open}</span>
    </Link>
  );
}
