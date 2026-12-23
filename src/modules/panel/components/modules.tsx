import Link from "next/link";
import { CircleAlert, CircleCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime, formatNumber, plural } from "@/lib/format";
import { moneyFormatter } from "@/modules/ads/model";
import { CLIENT_STATUS_LABELS } from "@/modules/core/labels";
import { changeText } from "@/modules/optimizer/components/action-views";
import type { Change, Details } from "@/modules/optimizer/model";
import { KIND_LABELS, STATUS_LABELS } from "@/modules/optimizer/model";
import { describeAlert } from "@/modules/orchestrator/model";
import type { ClientStatus } from "@/types/database";
import type { AgencyPanel, OptimizationPanel, PortfolioClient } from "../data";
import { costPer } from "../metrics";
import { Nothing, Section, Tally } from "./parts";

type ClientRef = { name: string; slug: string };
type Clients = Map<string, ClientRef>;

export const activeCampaigns = (c: Pick<PortfolioClient, "ads">) => c.ads.campaigns.filter((x) => x.status === "ACTIVE").length;

/* ----------------------------------------------------------------- clientes */
export function PortfolioTable({ clients }: { clients: PortfolioClient[] }) {
  if (!clients.length) return <Nothing>Nenhum cliente ainda. <Link href="/clients" className="text-primary hover:underline">Cadastrar cliente</Link></Nothing>;
  const heads = ["Contas Meta", "Campanhas ativas", "Formulários no ar", "Investimento", "Leads", "CPL", "Qualificados", "Custo por qualificado", "Reuniões"];
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <Table>
        <TableHeader><TableRow><TableHead className="bg-card pl-4 max-sm:sticky max-sm:left-0 max-sm:z-10">Cliente</TableHead>{heads.map((h) => <TableHead key={h} className="h-auto min-w-20 py-2 text-right whitespace-normal last:pr-4">{h}</TableHead>)}</TableRow></TableHeader>
        <TableBody>
          {clients.map((c) => {
            const t = c.ads.totals[0];
            const money = moneyFormatter(t?.currency ?? "BRL");
            const cells = [
              c.ads.accounts === 0 ? "Nenhuma" : formatNumber(c.ads.accounts), formatNumber(activeCampaigns(c)), formatNumber(c.numbers.forms.filter((f) => f.published).length),
              t ? money(t.spend) : "—", formatNumber(c.numbers.leads), money(t ? costPer(t.spend, t.leads) : null), formatNumber(c.numbers.qualified), money(t ? costPer(t.spend, t.qualified) : null), formatNumber(c.numbers.meetings),
            ];
            return (
              <TableRow key={c.id}>
                <TableCell className="max-w-44 pl-4 max-sm:sticky max-sm:left-0 max-sm:z-10 max-sm:bg-card font-medium">
                  <Link href={`/c/${c.slug}`} className="block truncate underline-offset-4 hover:text-primary hover:underline" title={c.name}>{c.name}</Link>
                  {c.status !== "active" ? <span className="text-xs font-normal text-muted-foreground">{CLIENT_STATUS_LABELS[c.status as ClientStatus]}</span> : null}
                  {c.ads.problems.length ? <span className="block text-xs font-normal text-destructive">Meta fora do ar</span> : null}
                </TableCell>
                {cells.map((v, i) => <TableCell key={heads[i]} className="text-right tabular-nums last:pr-4">{v}</TableCell>)}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

/* ---------------------------------------------------------------------- SDR */
export function ClinicFunnel({ clinics }: { clinics: AgencyPanel["numbers"]["clinics"] }) {
  if (clinics.found === 0) return <Nothing>Nenhuma clínica encontrada neste período. <Link href="/prospecting" className="text-primary hover:underline">Abrir Prospecção</Link></Nothing>;
  const steps = [
    { label: "Encontradas", value: clinics.found }, { label: "Qualificadas", value: clinics.qualified }, { label: "Contatadas", value: clinics.contacted },
    { label: "Responderam", value: clinics.replied }, { label: "Marcaram reunião", value: clinics.meetings }, { label: "Viraram clientes", value: clinics.won },
  ];
  const share = (n: number) => `${((n / clinics.found) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
  return (
    <ol className="space-y-3 rounded-xl border bg-card p-5 sm:p-6">
      {steps.map((s) => (
        <li key={s.label} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[9rem_1fr_7rem]">
          <span>{s.label}</span>
          <span className="order-last col-span-2 h-5 sm:order-none sm:col-span-1" aria-hidden><span className="block h-full rounded-r bg-primary" style={{ width: `${(s.value / clinics.found) * 100}%`, minWidth: s.value ? 3 : 0 }} /></span>
          <span className="text-right tabular-nums"><strong className="font-semibold">{formatNumber(s.value)}</strong> <span className="text-muted-foreground">{share(s.value)}</span></span>
        </li>
      ))}
    </ol>
  );
}

/* --------------------------------------------------------------- otimização */
type Action = OptimizationPanel["history"][number];
const target = (a: Action) => (a.level === "campaign" ? a.campaign_name : `${a.object_name}, em ${a.campaign_name}`);
const change = (a: Action) => (a.after ? `${changeText((a.result && a.observed ? a.observed : a.before) as Change | null, a.currency)} para ${changeText((a.result ?? a.after) as Change, a.currency)}` : null);

export function ProposalList({ actions, clients, empty }: { actions: Action[]; clients: Clients; empty: string }) {
  if (!actions.length) return <Nothing>{empty}</Nothing>;
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {actions.map((a) => {
        const client = clients.get(a.client_id);
        if (!client) return null;
        return (
          <li key={a.id} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 p-4 text-sm sm:px-5">
            <div className="min-w-0 flex-1 basis-64 space-y-1">
              <p className="font-medium">{KIND_LABELS[a.kind] ?? a.kind}{change(a) ? <span className="font-normal text-muted-foreground">: de {change(a)}</span> : null}</p>
              <p className="break-words text-muted-foreground">{client.name}. {target(a)}</p>
              <p className="max-w-prose">{(a.details as unknown as Details).reason}</p>
              {a.after ? <p className="text-xs text-muted-foreground">Vale até {formatDateTime(a.expires_at)}</p> : null}
            </div>
            <Link href={`/c/${client.slug}/otimizacao`} className="font-medium text-primary underline-offset-4 hover:underline" aria-label={`Revisar em ${client.name}`}>Revisar</Link>
          </li>
        );
      })}
    </ul>
  );
}

export function ActionHistory({ actions, clients }: { actions: Action[]; clients: Clients }) {
  if (!actions.length) return <Nothing>Nenhuma proposta decidida ainda.</Nothing>;
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {actions.map((a) => (
        <li key={a.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 p-4 text-sm sm:px-5">
          <span className="w-36 text-xs text-muted-foreground tabular-nums">{formatDateTime(a.decided_at ?? a.created_at)}</span>
          <span className="min-w-0 flex-1 basis-64 break-words"><span className="font-medium">{KIND_LABELS[a.kind] ?? a.kind}</span>{change(a) ? `, de ${change(a)}` : ""}<span className="block text-muted-foreground">{clients.get(a.client_id)?.name ?? "Cliente"}. {target(a)}</span></span>
          <Badge variant={a.status === "failed" || a.status === "uncertain" ? "destructive" : "outline"}>{STATUS_LABELS[a.status]}{a.origin === "autonomy" ? ", automática" : ""}</Badge>
        </li>
      ))}
    </ul>
  );
}

export function AlertList({ alerts, clients, max }: { alerts: OptimizationPanel["alerts"]; clients: Clients; max?: number }) {
  if (!alerts.length) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><CircleCheck className="size-4 text-success" aria-hidden />Nenhum alerta em aberto.</p>;
  const shown = max ? alerts.slice(0, max) : alerts;
  return (
    <ul className="space-y-3 text-sm">
      {shown.map((a, i) => {
        const d = describeAlert(a, a.client_id ? clients.get(a.client_id) : undefined);
        return <li key={i} className="flex gap-2"><CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden /><Link href={d.href} className="underline-offset-4 hover:underline">{d.text}</Link></li>;
      })}
      {alerts.length > shown.length ? <li className="pl-6 text-muted-foreground">E mais {alerts.length - shown.length}.</li> : null}
    </ul>
  );
}

/* -------------------------------------------------------------- visão geral */
export function ModuleSummaries({ panel, optimization, clients, tabHref }: { panel: AgencyPanel; optimization: OptimizationPanel; clients: Clients; tabHref: (tab: string) => string }) {
  const { clinics, activity, commercial_meetings } = panel.numbers;
  const active = panel.clients.filter((c) => c.status === "active").length;
  const top = panel.clients.filter((c) => c.ads.totals.length || c.numbers.leads).slice(0, 4);
  return (
    <div className="grid gap-px overflow-hidden rounded-2xl border bg-border lg:grid-cols-3">
      <Section title="Clientes" description={plural(active, "cliente ativo", "clientes ativos")} href={tabHref("clientes")} linkLabel="Ver carteira" className="bg-card p-5 sm:p-6">
        {top.length ? (
          <ul className="divide-y text-sm">
            {top.map((c) => {
              const t = c.ads.totals[0];
              const cost = t ? costPer(t.spend, t.qualified) : null;
              return (
                <li key={c.id} className="flex items-baseline justify-between gap-4 py-2.5">
                  <span className="min-w-0"><Link href={`/c/${c.slug}`} className="block truncate font-medium underline-offset-4 hover:text-primary hover:underline">{c.name}</Link><span className="text-xs text-muted-foreground">{t ? `${moneyFormatter(t.currency)(t.spend)} investidos` : "Sem anúncios"}, {plural(c.numbers.leads, "lead", "leads")}</span></span>
                  <span className="shrink-0 text-right"><span className="font-semibold tabular-nums">{moneyFormatter(t?.currency ?? "BRL")(cost)}</span><span className="block text-xs text-muted-foreground">por qualificado</span></span>
                </li>
              );
            })}
          </ul>
        ) : <p className="text-sm text-muted-foreground">Os clientes aparecem aqui quando tiverem leads ou anúncios no período.</p>}
      </Section>
      <Section title="Comercial NASS" description={plural(commercial_meetings, "reunião marcada", "reuniões marcadas")} href={tabHref("sdr")} linkLabel="Ver SDR" className="bg-card p-5 sm:p-6">
        <Tally items={[{ label: "Clínicas encontradas", value: clinics.found }, { label: "Clínicas contatadas", value: activity.contacts }, { label: "Clínicas que responderam", value: activity.replies }, { label: "Reuniões vindas do SDR", value: activity.meetings }]} />
      </Section>
      <Section title="Otimização" description={optimization.approvals.length ? plural(optimization.approvals.length, "aprovação espera você", "aprovações esperam você") : "Nenhuma aprovação pendente"} href={tabHref("otimizacao")} linkLabel="Ver tudo" className="bg-card p-5 sm:p-6">
        <Tally items={[{ label: "Recomendações em aberto", value: optimization.advice.length }, { label: "Ações executadas no período", value: optimization.executed }]} />
        <AlertList alerts={optimization.alerts} clients={clients} max={3} />
      </Section>
    </div>
  );
}
