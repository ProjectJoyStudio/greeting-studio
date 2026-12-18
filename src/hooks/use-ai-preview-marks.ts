// Which previews show the visible AI icon. The server decides, by the same rules as a release;
// while AI content marking is switched off this is one small request per ten minutes and no
// preview changes.
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAuth } from "@/lib/auth/AuthContext";
import type { MarkingProduct } from "@/lib/content-marking/model";
import { getPreviewDisclosure } from "@/lib/content-marking/release.functions";

export interface PreviewItem {
  product: MarkingProduct;
  // The item's name in the marking system, for example "card:<id>".
  ref: string;
}

export function useAiPreviewMarks(items: readonly PreviewItem[]): (product: MarkingProduct, ref: string | null | undefined) => boolean {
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
    staleTime: 5 * 60_000,
    retry: false,
  });
  const marked = new Set(data?.refs ?? []);
  return (product, ref) => !!ref && marked.has(`${product}:${ref}`);
}
