import {useI18n} from '@/lib/i18n';
import type {AdminLiveStorageFile} from '@/lib/admin/user-live-cards.functions';
import type {DeletedLiveCardRow} from '@/lib/admin/deleted-live-cards.functions';
const LABELS = {
 en:['Order / session','Order status','First file delivery','Retention deadline','Deleted','Recovery deadline','Recovery protection','Physical deletion','Legacy dates not converted'],
 ru:['Заказ / сессия','Состояние заказа','Первая выдача файла','Срок хранения','Удалено','Срок восстановления','Защита после восстановления','Физическое удаление','Исторические даты не пересчитаны'],
 de:['Auftrag / Sitzung','Auftragsstatus','Erste Dateiauslieferung','Aufbewahrungsfrist','Gelöscht','Wiederherstellungsfrist','Wiederherstellungsschutz','Physische Löschung','Alte Daten nicht umgerechnet'],
 uk:['Замовлення / сесія','Стан замовлення','Перша видача файлу','Строк зберігання','Видалено','Строк відновлення','Захист після відновлення','Фізичне видалення','Історичні дати не перераховані'],
 fr:['Commande / session','État de la commande','Première remise du fichier','Fin de conservation','Supprimé','Fin de récupération','Protection après récupération','Suppression physique','Anciennes dates non converties'],
 pl:['Zamówienie / sesja','Stan zamówienia','Pierwsze przekazanie pliku','Termin przechowywania','Usunięto','Termin odzyskania','Ochrona po odzyskaniu','Fizyczne usunięcie','Daty historyczne bez zmian'],
};
export function LiveLifecycleDetails({value}:{value:DeletedLiveCardRow['lifecycle']}) {
 const {lang}=useI18n();const l=LABELS[lang];
 if(!value)return <p className="text-xs text-muted-foreground">{l[8]}</p>;
 const date=(s:string|null)=>s?new Date(s).toLocaleString(lang):'—';
 const items=[`${value.orderId} / ${value.sessionId}`,value.status,date(value.firstDeliveredAt),date(value.retentionDeadline),date(value.deletedAt),date(value.recoveryDeadline),date(value.recoveryHoldUntil),value.physicalDeletion];
 return <dl className="my-3 grid gap-2 text-xs sm:grid-cols-2">{items.map((v,i)=><div key={i}><dt className="font-medium">{l[i]}</dt><dd className="break-all text-muted-foreground">{v}</dd></div>)}{value.deletionError&&<p role="alert" className="text-destructive">{value.deletionError}</p>}</dl>;
}
export function LiveStorageFiles({files}:{files:AdminLiveStorageFile[]}) {
 return <div className="mt-4 space-y-2 text-xs"><p className="font-medium">R2 PRIMARY / B2 BACKUP</p>{files.map(f=><div key={f.role+f.object_key} className="rounded-lg border border-border/60 p-2 text-muted-foreground"><p className="font-medium text-foreground">{f.role} · {f.provider==='r2'?'R2 + B2':'legacy'}</p><p className="break-all">{f.object_key}</p>{f.provider==='r2'&&<p>R2: {f.r2_status} · B2: {f.b2_status} · SHA-256: {f.checksum_match===null?'—':f.checksum_match?'match':'MISMATCH'}{f.b2_verified_at&&` · B2 verified ${f.b2_verified_at}`}{f.b2_error&&` · ${f.b2_error}`}</p>}</div>)}</div>;
}
