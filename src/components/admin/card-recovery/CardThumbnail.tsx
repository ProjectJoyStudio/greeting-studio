import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Copy, ImageOff } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { getCardThumbnail } from "@/lib/admin/card-recovery.functions";

/** 60×60 thumbnail loaded only when the row scrolls into view; click opens a larger preview. */
export function CardThumbnail({ cardId, draft = false }: { cardId: string; draft?: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const fetchThumb = useServerFn(getCardThumbnail);
  useEffect(() => {
    const el = ref.current;
    if (!el || visible) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setVisible(true); io.disconnect(); } }, { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);
  const q = useQuery({
    queryKey: ["admin-card-thumb", cardId, draft],
    queryFn: () => fetchThumb({ data: { cardId, draft } }),
    enabled: visible,
    staleTime: 8 * 60 * 1000,
    retry: false,
  });
  const url = !failed ? q.data?.url ?? null : null;
  const noImage = q.isError || failed || (q.data && !q.data.url);
  return (
    <>
      <button
        ref={ref}
        type="button"
        disabled={!url}
        onClick={() => setOpen(true)}
        title={q.data?.kind === "original" ? "Original image (no saved text version)" : undefined}
        className="flex h-[60px] w-[60px] shrink-0 items-center justify-center overflow-hidden rounded-md border border-border/60 bg-muted"
      >
        {url ? (
          <img src={url} alt="" loading="lazy" onError={() => setFailed(true)} className="h-full w-full object-contain" />
        ) : noImage ? (
          <ImageOff className="h-5 w-5 text-muted-foreground" aria-label="No image" />
        ) : null}
      </button>
      {url && (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent className="max-w-3xl">
            <DialogTitle className="font-mono text-xs">{cardId}</DialogTitle>
            <img src={url} alt="" className="max-h-[75vh] w-full object-contain" />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

export function CardIdCell({ id, full = false }: { id: string; full?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-1">
      <span className="break-all font-mono text-xs font-semibold" title={id}>{full ? id : id.slice(0, 8)}</span>
      <button
        type="button"
        aria-label="Copy card ID"
        title={id}
        onClick={() => navigator.clipboard.writeText(id).then(() => toast.success(id), () => toast.error(id))}
        className="rounded p-1 text-muted-foreground hover:bg-secondary"
      >
        <Copy className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
