// Which previews show the visible AI icon, and how it looks. The server decides, by the same
// rules as a release, and sends the icon appearance saved in the administration with its answer;
// while AI content marking is switched off this is one small request per ten minutes and no
// preview changes. Order 32: while marking is on the answer is asked again every minute and when
// the window is looked at again, so a changed appearance is not shown from an old answer.
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAuth } from "@/lib/auth/AuthContext";
import { iconStyleFor, safeMarkLook, type IconStyle } from "@/lib/content-marking/icon";
import type { MarkingProduct } from "@/lib/content-marking/model";
import { getPreviewDisclosure } from "@/lib/content-marking/release.functions";

export interface PreviewItem {
  product: MarkingProduct;
  // The item's name in the marking system, for example "card:<id>".
  ref: string;
}

/** Answers the icon to lay over an item's preview, or false when it carries none. */
export function useAiPreviewMarks(items: readonly PreviewItem[]): (product: MarkingProduct, ref: string | null | undefined) => IconStyle | false {
  const { user } = useAuth();
  const ask = useServerFn(getPreviewDisclosure);
  const list = items.slice(0, 60);
  const key = list.map((i) => `${i.product}:${i.ref}`).sort().join("|");
  const state = useQuery({
    queryKey: ["ai-preview-marks", "state", user?.id ?? null],
    queryFn: async () => (await ask({ data: { items: [] } })).active,
    enabled: Boolean(user),
    staleTime: 10 * 60_000,
    retry: false,
  });
  const { data } = useQuery({
    queryKey: ["ai-preview-marks", "items", user?.id ?? null, key],
    queryFn: () => ask({ data: { items: list.map((i) => ({ product: i.product, ref: i.ref })) } }),
    enabled: Boolean(user) && state.data === true && list.length > 0,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const marked = new Set(data?.refs ?? []);
  const look = safeMarkLook(data?.look);
  const kinds = data?.kinds ?? {};
  return (product, ref) => {
    const name = `${product}:${ref ?? ""}`;
    return !!ref && marked.has(name) ? iconStyleFor(look, kinds[name] ?? "general") : false;
  };
}
