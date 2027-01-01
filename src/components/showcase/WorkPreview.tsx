import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { getAdminShowcasePreview, getPublicShowcasePreview } from "@/lib/showcase/showcase.functions";
import { sw } from "@/lib/showcase/i18n";

export function WorkPreview({ id, title, admin = false, onClose, children }: {
  id: string; title: string; admin?: boolean; onClose: () => void; children?: React.ReactNode;
}) {
  const { lang } = useI18n();
  const publicPreview = useServerFn(getPublicShowcasePreview);
  const adminPreview = useServerFn(getAdminShowcasePreview);
  const result = useQuery({ queryKey: ["showcase-preview", admin, id],
    queryFn: () => admin ? adminPreview({ data: { id } }) : publicPreview({ data: { id } }),
    staleTime: 0, gcTime: 0, retry: false,
  });
  return <Dialog open onOpenChange={(value) => { if (!value) onClose(); }}>
    <DialogContent className="max-h-[90vh] max-w-[min(92vw,860px)] overflow-y-auto rounded-3xl">
      <DialogTitle>{title}</DialogTitle><DialogDescription className="sr-only">{sw(lang, "preview")}</DialogDescription>
      {result.isPending ? <p>{sw(lang, "load")}</p> : result.isError ? <p role="alert">{sw(lang, "unavailable")}</p> : result.data.contentType.startsWith("video/")
        ? <video src={result.data.url} controls playsInline preload="none" className="max-h-[65vh] w-full" />
        : <img src={result.data.url} alt={title} className="max-h-[65vh] w-full object-contain" />}
      <div className="flex flex-wrap justify-end gap-3">{children}<Button variant="outline" onClick={onClose}>{sw(lang, "close")}</Button></div>
    </DialogContent>
  </Dialog>;
}