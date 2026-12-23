import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/app/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { requireAgency, type MemberSession } from "@/lib/auth";
import { plural } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AdsFiltersBar } from "@/modules/ads/components/ads-filters";
import { parseAdsFilters, type AdsFilters } from "@/modules/ads/filters";
import { ActionHistory, AlertList, ClinicFunnel, ModuleSummaries, PortfolioTable, ProposalList } from "@/modules/panel/components/modules";
import { Section, Tally } from "@/modules/panel/components/parts";
import { addNumbers, WaterlinePanel } from "@/modules/panel/components/waterline-panel";
import { getAgencyPanel, getOptimizationPanel, panelRange } from "@/modules/panel/data";

export const metadata: Metadata = { title: "Painel" };
/** Com o cache vazio, várias contas da Meta são consultadas em sequência. */
export const maxDuration = 60;

const TABS = { geral: "Visão geral", clientes: "Clientes", sdr: "SDR", otimizacao: "Otimização" };
type Tab = keyof typeof TABS;
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function PanelPage(props: Props) {
  return (
    <div className="space-y-6">
      <PageHeader title="Painel da NASS" description="Anúncios, leads e comercial de todos os clientes, no mesmo período." />
      <Suspense fallback={<PanelSkeleton />}><Panel {...props} /></Suspense>
    </div>
  );
}

async function Panel({ searchParams }: Props) {
  const session = await requireAgency();
  const params = await searchParams;
  const tab: Tab = typeof params.ver === "string" && Object.hasOwn(TABS, params.ver) ? (params.ver as Tab) : "geral";
  const filters = parseAdsFilters(params);
  const tabHref = (t: string) => {
    const qs = new URLSearchParams({ ver: t, period: filters.period });
    if (filters.period === "custom") for (const key of ["from", "to"] as const) if (filters[key]) qs.set(key, filters[key]);
    return `/dashboard?${qs}`;
  };
  return (
    <>
      <div className="flex flex-col-reverse gap-3 border-b sm:flex-row sm:items-end sm:justify-between">
        <nav aria-label="Módulos do painel" className="-mb-px flex gap-1 overflow-x-auto">
          {(Object.keys(TABS) as Tab[]).map((t) => <Link key={t} href={tabHref(t)} aria-current={t === tab ? "page" : undefined} className={cn("border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors", t === tab ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>{TABS[t]}</Link>)}
        </nav>
        <div className="sm:pb-2"><AdsFiltersBar filters={filters} accounts={[]} accountId="" range={panelRange(filters)} /></div>
      </div>
      <Suspense key={JSON.stringify([tab, filters])} fallback={<PanelSkeleton />}>
        {tab === "otimizacao" ? <Optimization session={session} filters={filters} /> : <Results session={session} filters={filters} tab={tab} tabHref={tabHref} />}
      </Suspense>
    </>
  );
}

const refs = (session: MemberSession) => new Map(session.access.map((c) => [c.clientId, { name: c.name, slug: c.slug }]));

async function Results({ session, filters, tab, tabHref }: { session: MemberSession; filters: AdsFilters; tab: Exclude<Tab, "otimizacao">; tabHref: (tab: string) => string }) {
  const range = panelRange(filters);
  const [panel, optimization] = await Promise.all([getAgencyPanel(session, filters), tab === "geral" ? getOptimizationPanel(session, range.since, range.until) : null]);

  if (tab === "clientes") {
    return (
      <Section title="Carteira de clientes" description="Do maior para o menor investimento. Abra um cliente para ver campanhas, formulários e contas." href="/clients" linkLabel="Editar cadastros">
        <PortfolioTable clients={panel.clients} />
        <p className="text-xs text-muted-foreground">CPL e custo por qualificado usam só os leads ligados a uma campanha. Clientes arquivados não aparecem.</p>
      </Section>
    );
  }
  if (tab === "sdr") {
    const { clinics, activity, commercial_meetings } = panel.numbers;
    return (
      <div className="grid items-start gap-8 lg:grid-cols-[2fr_1fr]">
        <Section title="Até onde chegaram" description="Clínicas encontradas no período e a situação de cada uma hoje." href="/prospecting" linkLabel="Abrir Prospecção"><ClinicFunnel clinics={clinics} /></Section>
        <Section title="Trabalho no período" description="Inclui clínicas encontradas antes.">
          <Tally items={[{ label: "Clínicas contatadas", value: activity.contacts }, { label: "Clínicas que responderam", value: activity.replies }, { label: "Reuniões marcadas pelo SDR", value: activity.meetings }, { label: "Reuniões comerciais no total", value: commercial_meetings }]} />
        </Section>
      </div>
    );
  }
  return (
    <div className="space-y-8">
      <WaterlinePanel numbers={addNumbers(panel.clients.map((c) => c.numbers))} ads={panel.ads} since={panel.since} until={panel.until} showAds />
      <ModuleSummaries panel={panel} optimization={optimization!} clients={refs(session)} tabHref={tabHref} />
    </div>
  );
}

async function Optimization({ session, filters }: { session: MemberSession; filters: AdsFilters }) {
  const { since, until } = panelRange(filters);
  const data = await getOptimizationPanel(session, since, until);
  const clients = refs(session);
  return (
    <div className="grid items-start gap-8 lg:grid-cols-[2fr_1fr]">
      <div className="min-w-0 space-y-8">
        <Section title="Aprovações necessárias" description="Mudam a campanha na Meta. Nada acontece sem a sua decisão."><ProposalList actions={data.approvals} clients={clients} empty="Nenhuma mudança espera aprovação." /></Section>
        <Section title="Recomendações em aberto" description="O agente aconselha; a mudança é feita por vocês."><ProposalList actions={data.advice} clients={clients} empty="Nenhuma recomendação em aberto." /></Section>
        <Section title="Histórico" description="As 30 decisões mais recentes, de qualquer período."><ActionHistory actions={data.history} clients={clients} /></Section>
      </div>
      <div className="space-y-8 lg:order-none">
        <Section title="Alertas"><AlertList alerts={data.alerts} clients={clients} /></Section>
        <Section title="No período">
          <Tally items={[{ label: "Ações executadas", value: data.executed }]} />
          {data.waitingTasks ? <p className="text-sm"><Link href="/agents" className="text-primary underline-offset-4 hover:underline">{plural(data.waitingTasks, "tarefa de agente espera aprovação", "tarefas de agentes esperam aprovação")}</Link></p> : null}
        </Section>
      </div>
    </div>
  );
}

function PanelSkeleton() {
  return <div className="space-y-8"><Skeleton className="h-96 rounded-2xl" /><Skeleton className="h-64 rounded-2xl" /></div>;
}
