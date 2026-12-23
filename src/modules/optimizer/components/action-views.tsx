import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime } from "@/lib/format";
import { currencyUnit, moneyFormatter } from "@/modules/ads/model";
import type { ActionView } from "../data";
import { KIND_LABELS, STATUS_LABELS, type Change } from "../model";
import { CheckButton, DecideButtons, UndoButton } from "./controls";

const LEVELS = { campaign: "Campanha", adset: "Conjunto", ad: "Anúncio" };
export function changeText(change: Change | null, currency: string): string {
  if (!change) return "—";
  if ("daily_budget" in change) return `${moneyFormatter(currency)(change.daily_budget / currencyUnit(currency))} por dia`;
  return change.status === "ACTIVE" ? "Ativo" : change.status === "PAUSED" ? "Pausado" : "Outra situação";
}
const target = (a: ActionView) => (a.level === "campaign" ? `Campanha: ${a.campaign_name}` : `${LEVELS[a.level]}: ${a.object_name} · Campanha: ${a.campaign_name}`);

export function ProposalCard({ action: a, clientId, canDecide, blocked }: { action: ActionView; clientId: string; canDecide: boolean; blocked: boolean }) {
  const executable = a.after !== null;
  const { reason, evidence, impact, confidence, items, group } = a.details;
  const [from, to] = [changeText(a.before, a.currency), changeText(a.after, a.currency)];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">{KIND_LABELS[a.kind] ?? a.kind}{confidence ? <Badge variant="outline">Confiança {confidence === "high" ? "alta" : "média"}</Badge> : null}</CardTitle>
        <p className="text-sm break-words text-muted-foreground">{target(a)}</p>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {executable ? <p className="font-medium tabular-nums">{from} → {to}</p> : null}
        {group ? <p className="text-muted-foreground">{group}</p> : null}
        <p>{reason}</p>
        {evidence?.length ? (
          <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
            {evidence.map((e) => <div key={e.label}><dt className="text-xs text-muted-foreground">{e.label}</dt><dd className="font-medium tabular-nums">{e.value}</dd></div>)}
          </dl>
        ) : null}
        {items?.length ? <ul className="list-disc space-y-1 pl-5">{items.map((i) => <li key={i}>{i}</li>)}</ul> : null}
        {impact ? <p className="text-xs text-muted-foreground">Impacto: {impact}</p> : null}
        {executable ? <p className="text-xs text-muted-foreground">Vale até {formatDateTime(a.expires_at)}.</p> : null}
        {canDecide ? <DecideButtons clientId={clientId} actionId={a.id} executable={executable} blocked={blocked} title={KIND_LABELS[a.kind]} change={executable ? `${target(a)}. De ${from} para ${to}.` : null} /> : null}
      </CardContent>
    </Card>
  );
}

const TONE = { failed: "destructive", uncertain: "destructive", executed: "default" } as const;
const UNDO_DAYS = 30;

export function HistoryList({ actions, clientId, canDecide, stopped, now }: { actions: ActionView[]; clientId: string; canDecide: boolean; stopped: boolean; now: number }) {
  return (
    <ul className="divide-y rounded-xl border">
      {actions.map((a) => {
        const who = a.origin === "autonomy" ? "Automático" : a.decidedBy;
        const undoable = a.status === "executed" && a.kind !== "undo" && now - new Date(a.finished_at ?? 0).getTime() < UNDO_DAYS * 86_400_000;
        return (
          <li key={a.id} className="flex flex-wrap items-start justify-between gap-3 p-4 text-sm">
            <div className="min-w-0 flex-1 basis-64 space-y-1">
              <p className="flex flex-wrap items-center gap-2 font-medium">{KIND_LABELS[a.kind] ?? a.kind}<Badge variant={TONE[a.status as keyof typeof TONE] ?? "outline"}>{STATUS_LABELS[a.status]}</Badge></p>
              <p className="break-words text-muted-foreground">{target(a)}</p>
              {a.after ? <p className="tabular-nums">Antes: {changeText(a.observed ?? a.before, a.currency)} · {a.result ? "Depois" : "Proposto"}: {changeText(a.result ?? a.after, a.currency)}</p> : null}
              {a.error ? <p className="text-destructive">{a.error}</p> : null}
              {a.note ? <p>Motivo: {a.note}</p> : null}
              <p className="text-xs text-muted-foreground">{formatDateTime(a.decided_at ?? a.created_at)}{who ? ` · ${who}` : ""}</p>
            </div>
            {canDecide && undoable && !stopped ? <UndoButton clientId={clientId} actionId={a.id} change={`${target(a)}. Volta para ${changeText(a.before, a.currency)}.`} /> : null}
            {canDecide && (a.status === "uncertain" || a.status === "executing") ? <CheckButton clientId={clientId} actionId={a.id} /> : null}
          </li>
        );
      })}
    </ul>
  );
}
