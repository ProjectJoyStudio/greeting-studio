import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { getAdminShowcasePreview, getPublicShowcasePreview } from "@/lib/showcase/showcase.functions";
import { sw } from "@/lib/showcase/i18n";

const PREVIEW_OPENED = "showcase-preview-opened";

function releaseMedia(player: HTMLVideoElement | null) {
  if (!player) return;
  player.pause();
  player.removeAttribute("src");
  player.load();
}

function PreviewVideo({ url, poster, playerRef }: { url: string; poster?: string; playerRef: React.RefObject<HTMLVideoElement | null> }) {
  useEffect(() => {
    const player = playerRef.current;
    player?.setAttribute("src", url);
    return () => releaseMedia(player);
  }, [url, playerRef]);
  return <video ref={playerRef} src={url} data-showcase-player controls playsInline preload="none" {...(poster ? { poster } : {})}
    className="h-full w-full object-contain" onPlay={(event) => {
      for (const player of document.querySelectorAll<HTMLVideoElement>("video[data-showcase-player]")) {
        if (player !== event.currentTarget) player.pause();
      }
    }} />;
}

export function WorkPreview({ id, title, admin = false, poster, onClose, children }: {
  id: string; title: string; admin?: boolean; poster?: string; onClose: () => void; children?: React.ReactNode;
}) {
  const { lang } = useI18n();
  const playerRef = useRef<HTMLVideoElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [closed, setClosed] = useState(false);
  const close = () => {
    releaseMedia(playerRef.current);
    setClosed(true);
    closeRef.current();
  };
  useEffect(() => {
    // Stop earlier previews before this preview can load or play media.
    window.dispatchEvent(new Event(PREVIEW_OPENED));
    const dismiss = () => {
      releaseMedia(playerRef.current);
      setClosed(true);
      closeRef.current();
    };
    window.addEventListener(PREVIEW_OPENED, dismiss);
    return () => {
      window.removeEventListener(PREVIEW_OPENED, dismiss);
      releaseMedia(playerRef.current);
    };
  }, []);
  const publicPreview = useServerFn(getPublicShowcasePreview);
  const adminPreview = useServerFn(getAdminShowcasePreview);
  const result = useQuery({ queryKey: ["showcase-preview", admin, id],
    queryFn: () => admin ? adminPreview({ data: { id } }) : publicPreview({ data: { id } }),
    staleTime: 0, gcTime: 0, retry: false,
  });
  return <Dialog open={!closed} onOpenChange={(value) => { if (!value) close(); }}>
    <DialogContent className="max-h-[90vh] min-w-0 max-w-[min(92vw,860px)] overflow-y-auto rounded-3xl">
      <DialogTitle className="break-words">{title}</DialogTitle><DialogDescription className="sr-only">{sw(lang, "preview")}</DialogDescription>
      {!closed && (result.isPending ? <p>{sw(lang, "load")}</p> : result.isError ? <p role="alert">{sw(lang, "unavailable")}</p> : <div className="showcase-media-surface grid aspect-video max-h-[65vh] min-w-0 w-full place-items-center overflow-hidden rounded-xl">
        {result.data.contentType.startsWith("video/")
          ? <PreviewVideo key={result.data.url} url={result.data.url} {...(poster ? { poster } : {})} playerRef={playerRef} />
          : <img src={result.data.url} alt={title} className="h-full min-h-0 w-full object-contain" />}
      </div>)}
      <div className="flex min-w-0 flex-wrap justify-end gap-3">{children}<Button variant="outline" onClick={close}>{sw(lang, "close")}</Button></div>
    </DialogContent>
  </Dialog>;
}
