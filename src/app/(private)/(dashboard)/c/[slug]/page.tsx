import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Skeleton } from "@/components/ui/skeleton";
import { requireClient } from "@/lib/auth";
import { formatDateTime, formatNumber, plural } from "@/lib/format";
import { AdsFiltersBar } from "@/modules/ads/components/ads-filters";
import { parseAdsFilters } from "@/modules/ads/filters";
import { accountStatusLabel, moneyFormatter, statusLabel } from "@/modules/ads/model";
import { listAppointments } from "@/modules/crm/data";
import { Nothing, Section } from "@/modules/panel/components/parts";
import { WaterlinePanel } from "@/modules/panel/components/waterline-panel";
import { getClientPanel, panelRange } from "@/modules/panel/data";
import { costPer } from "@/modules/panel/metrics";

export const metadata: Metadata = { title: "Resumo" };
export const maxDuration = 60;
type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function ClientPage(props: Props) {
  return <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}><Summary {...props} /></Suspense>;
}

const TOP = 6;
async function Summary({ params, searchParams }: Props) {
  const session = await requireClient((await params).slug);
  const { client, can, supabase } = session;
  // O comercial da NASS é resumido no painel central.
  if (client.kind === "agency") redirect(`/c/${client.slug}/pipeline`);
  const filters = parseAdsFilters(await searchParams);
  const base = `/c/${client.slug}`;
  const showAds = can("ads.read");
  const [panel, appointments, open] = await Promise.all([
    getClientPanel(session, filters),
    listAppointments(session, "next"),
    can("ads.analyze") ? supabase.from("optimizer_actions").select("id", { count: "exact", head: true }).eq("client_id", client.clientId).eq("status", "proposed").gt("expires_at", new Date().toISOString()) : null,
  ]);
  if (open?.error) throw open.error;
  const upcoming = appointments.filter((a) => a.status === "scheduled").slice(0, 5);
  const { ads, numbers, accounts } = panel;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <AdsFiltersBar filters={filters} accounts={[]} accountId="" range={panelRange(filters)} />
        {open?.count ? <Link href={`${base}/otimizacao`} className="text-sm font-medium text-primary underline-offset-4 hover:underline">{plural(open.count, "proposta de otimização em aberto", "propostas de otimização em aberto")}</Link> : null}
      </div>
      <WaterlinePanel numbers={numbers} ads={ads} since={panel.since} until={panel.until} showAds={showAds} />

      {showAds ? (
        <Section title="Campanhas" href={accounts.length ? `${base}/campanhas` : undefined} linkLabel="Ver todas">
          {ads.campaigns.length ? (
            <div className="overflow-x-auto rounded-xl border bg-card">
              <table className="w-full text-sm">
                <thead><tr className="border-b text-xs text-muted-foreground">{["Campanha", "Investimento", "Leads", "CPL", "Qualificados", "Custo por qualificado"].map((h, i) => <th key={h} className={`px-4 py-2.5 font-medium ${i ? "text-right" : "text-left"}`}>{h}</th>)}</tr></thead>
                <tbody>
                  {ads.campaigns.slice(0, TOP).map((c) => {
                    const money = moneyFormatter(c.currency);
                    return (
                      <tr key={c.id} className="border-b last:border-0">
                        <td className="min-w-48 px-4 py-2.5"><span className="font-medium">{c.name}</span><span className="block text-xs text-muted-foreground">{statusLabel(c.status)}</span></td>
                        {[money(c.spend), formatNumber(c.leads), money(costPer(c.spend, c.leads)), formatNumber(c.qualified), money(costPer(c.spend, c.qualified))].map((v, i) => <td key={i} className="px-4 py-2.5 text-right whitespace-nowrap tabular-nums">{v}</td>)}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : <Nothing>{accounts.length ? "Nenhuma campanha para mostrar." : session.isAgency ? <>Nenhuma conta da Meta ligada a este cliente. <Link href="/integrations" className="text-primary hover:underline">Abrir Integrações</Link></> : "A agência ainda não ligou a sua conta de anúncios."}</Nothing>}
        </Section>
      ) : null}

      <div className="grid gap-px overflow-hidden rounded-2xl border bg-border lg:grid-cols-2">
        <Section title="Formulários" description="Visitas e respostas concluídas no período." className="bg-card p-5 sm:p-6">
          {numbers.forms.length ? (
            <ul className="divide-y text-sm">
              {numbers.forms.map((f) => (
                <li key={f.id} className="flex items-baseline justify-between gap-4 py-2.5">
                  <span className="min-w-0">
                    {f.published ? <a href={`/f/${f.slug}`} target="_blank" rel="noreferrer" className="block truncate font-medium underline-offset-4 hover:text-primary hover:underline">{f.title}</a> : <span className="block truncate font-medium">{f.title}</span>}
                    <span className="text-xs text-muted-foreground">{f.published ? "No ar" : "Fora do ar"}</span>
                  </span>
                  <span className="shrink-0 text-right tabular-nums"><span className="font-semibold">{plural(f.completes, "resposta", "respostas")}</span><span className="block text-xs text-muted-foreground">{plural(f.views, "visita", "visitas")}{f.views >= f.completes && f.views > 0 ? `, ${Math.round((f.completes / f.views) * 100)}% concluíram` : ""}</span></span>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted-foreground">Nenhum formulário ligado a este cliente.</p>}
        </Section>
        <Section title="Próximas reuniões" description={`${plural(numbers.meetings, "marcada", "marcadas")} no período.`} href={`${base}/agenda`} linkLabel="Ver agenda" className="bg-card p-5 sm:p-6">
          {upcoming.length ? (
            <ul className="divide-y text-sm">{upcoming.map((a) => <li key={a.id} className="flex items-baseline justify-between gap-4 py-2.5"><Link href={`${base}/leads/${a.lead_id}`} className="min-w-0 truncate font-medium underline-offset-4 hover:text-primary hover:underline">{a.lead?.name ?? a.title}</Link><span className="shrink-0 text-muted-foreground tabular-nums">{formatDateTime(a.starts_at)}</span></li>)}</ul>
          ) : <p className="text-sm text-muted-foreground">Nenhuma reunião marcada daqui para a frente.</p>}
        </Section>
      </div>

      {showAds && accounts.length ? (
        <Section title="Contas da Meta">
          <ul className="flex flex-wrap gap-x-8 gap-y-2 text-sm">{accounts.map((a) => <li key={a.id}><span className="font-medium">{a.name}</span> <span className="text-muted-foreground">{accountStatusLabel(a.account_status)}</span></li>)}</ul>
        </Section>
      ) : null}
    </div>
  );
}
