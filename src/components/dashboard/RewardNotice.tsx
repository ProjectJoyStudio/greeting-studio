import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/lib/auth/AuthContext";
import { useRefreshCreditBalance } from "@/lib/credits/useCreditBalance";
import { useI18n } from "@/lib/i18n";
import type { Lang } from "@/lib/i18n/types";
import { acknowledgeRewardNoticeFn, listRewardNoticesFn, translateRewardReasonFn } from "@/lib/rewards/reward-notice.functions";
import { REWARD_LANGS, type RewardLang, type RewardNotice as Notice } from "@/lib/rewards/reward-notice";

type Text = { title: string; message: string; credits: string; reason: string; close: string };
const TEXT: Record<Lang, Text> = {
  en: { title: "Congratulations!", message: "Thank you for being with Project Joy. We have added gift credits to your balance.", credits: "Gift credits", reason: "Why you received this gift", close: "Close" },
  ru: { title: "Поздравляем!", message: "Спасибо, что вы с Project Joy. Мы добавили подарочные кредиты на ваш баланс.", credits: "Подарочные кредиты", reason: "За что этот подарок", close: "Закрыть" },
  uk: { title: "Вітаємо!", message: "Дякуємо, що ви з Project Joy. Ми додали подарункові кредити на ваш баланс.", credits: "Подарункові кредити", reason: "За що цей подарунок", close: "Закрити" },
  pl: { title: "Gratulacje!", message: "Dziękujemy, że jesteś z Project Joy. Dodaliśmy kredyty w prezencie do Twojego salda.", credits: "Kredyty w prezencie", reason: "Za co ten prezent", close: "Zamknij" },
  de: { title: "Herzlichen Glückwunsch!", message: "Danke, dass Sie bei Project Joy sind. Wir haben Ihrem Guthaben Geschenk-Credits hinzugefügt.", credits: "Geschenk-Credits", reason: "Wofür dieses Geschenk ist", close: "Schließen" },
  fr: { title: "Félicitations !", message: "Merci d’être avec Project Joy. Nous avons ajouté des crédits cadeaux à votre solde.", credits: "Crédits cadeaux", reason: "Pourquoi ce cadeau", close: "Fermer" },
};

function GiftBox() {
  return (
    <svg viewBox="0 0 120 120" className="mx-auto h-28 w-28" aria-hidden="true">
      <circle cx="60" cy="62" r="54" className="fill-primary/10" />
      <path d="M22 26l2.5 6 6 2.5-6 2.5-2.5 6-2.5-6-6-2.5 6-2.5zM98 20l1.8 4.2 4.2 1.8-4.2 1.8L98 32l-1.8-4.2L92 26l4.2-1.8zM100 84l1.5 3.5 3.5 1.5-3.5 1.5L100 94l-1.5-3.5L95 89l3.5-1.5z" className="fill-primary/50" />
      <rect x="32" y="58" width="56" height="40" rx="5" className="fill-primary" />
      <rect x="27" y="46" width="66" height="15" rx="4" className="fill-primary" />
      <rect x="27" y="58" width="66" height="3" className="fill-foreground/15" />
      <rect x="54" y="46" width="12" height="52" className="fill-primary-foreground" />
      <path d="M60 46c-6-14-22-16-22-7 0 7 12 8 22 7zM60 46c6-14 22-16 22-7 0 7-12 8-22 7z" className="fill-primary-foreground stroke-primary" strokeWidth="2.5" strokeLinejoin="round" />
      <circle cx="60" cy="45" r="5" className="fill-primary-foreground stroke-primary" strokeWidth="2.5" />
    </svg>
  );
}

/** One-time congratulation for each manual reward. A notice is acknowledged only when the customer closes it. */
export function RewardNotice() {
  const { lang } = useI18n();
  const text = TEXT[lang as Lang] ?? TEXT.en;
  const list = useServerFn(listRewardNoticesFn);
  const acknowledge = useServerFn(acknowledgeRewardNoticeFn);
  const translate = useServerFn(translateRewardReasonFn);
  const reader: RewardLang = (REWARD_LANGS as readonly string[]).includes(lang) ? (lang as RewardLang) : "en";
  const client = useQueryClient();
  // Keyed by account, so one person never sees notices loaded for another in the same browser.
  const { user } = useAuth();
  const queryKey = ["reward-notices", user?.id ?? "", reader];
  // Notices closed in this visit; one whose acknowledgement failed stays unrecorded and returns next visit.
  const [closed, setClosed] = useState<string[]>([]);
  const { data } = useQuery({ queryKey, queryFn: () => list({ data: { lang: reader } }), staleTime: Infinity, refetchOnWindowFocus: false, retry: false });
  const closing = useMutation({
    mutationFn: (id: string) => acknowledge({ data: { id } }),
    onSuccess: (result, id) => {
      if (!result.ok) return;
      client.setQueryData<{ notices: Notice[] }>(queryKey, old => old && { notices: old.notices.filter(n => n.id !== id) });
    },
  });
  const notice = data?.notices.find(n => !closed.includes(n.id));
  // A reward has already been added on the server: the shared balance shows it with the notice.
  const refreshCredits = useRefreshCreditBalance();
  const noticeId = notice?.id;
  useEffect(() => { if (noticeId) refreshCredits(); }, [noticeId, refreshCredits]);
  // The reason in the reader's language: asked once, saved on the server; the original shows meanwhile and on failure.
  const wording = useQuery({
    queryKey: ["reward-reason", user?.id ?? "", notice?.id ?? "", reader],
    queryFn: () => translate({ data: { id: notice?.id ?? "", lang: reader } }),
    enabled: Boolean(notice?.translate), staleTime: Infinity, refetchOnWindowFocus: false, retry: false,
  });
  if (!notice) return null;
  const reason = wording.data?.text ?? notice.translated ?? notice.reason;
  const close = () => {
    setClosed(ids => [...ids, notice.id]);
    closing.mutate(notice.id);
  };
  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogContent className="max-w-md text-center">
        <GiftBox />
        <DialogHeader className="sm:text-center">
          <DialogTitle className="font-display text-2xl">{text.title}</DialogTitle>
          <DialogDescription>{text.message}</DialogDescription>
        </DialogHeader>
        <div className="rounded-2xl bg-primary/10 px-4 py-3">
          <p className="text-xs text-muted-foreground">{text.credits}</p>
          <p className="font-display text-4xl font-semibold text-primary">+{new Intl.NumberFormat(lang).format(notice.amount)}</p>
        </div>
        {reason && (
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">{text.reason}</p>
            <p className="whitespace-pre-wrap break-words text-sm text-foreground">{reason}</p>
          </div>
        )}
        <DialogFooter className="sm:justify-center">
          <Button type="button" className="min-h-11 min-w-32" onClick={close}>{text.close}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
