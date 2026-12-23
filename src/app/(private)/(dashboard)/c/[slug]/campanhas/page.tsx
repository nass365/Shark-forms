import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight, Megaphone, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { requireClient } from "@/lib/auth";
import { formatDateOnly, formatDateTime } from "@/lib/format";
import { AdsFiltersBar } from "@/modules/ads/components/ads-filters";
import { AdsTable, MetricCards } from "@/modules/ads/components/ads-table";
import { getAdsView, listClientAdAccounts, type AdsView } from "@/modules/ads/data";
import { parseAdsFilters } from "@/modules/ads/filters";
import { MetaError } from "@/modules/ads/graph";
import { META_ERROR_TEXT } from "@/modules/ads/messages";
import type { AdRow } from "@/modules/ads/model";

export const metadata: Metadata = { title: "Campanhas" };
type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function CampaignsPage(props: Props) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
      <Campaigns {...props} />
    </Suspense>
  );
}

async function Campaigns({ params, searchParams }: Props) {
  const session = await requireClient((await params).slug);
  if (!session.can("ads.read")) notFound();
  const raw = await searchParams;
  const filters = parseAdsFilters(raw);
  const accounts = await listClientAdAccounts(session);

  if (accounts.length === 0) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon"><Megaphone /></EmptyMedia>
          <EmptyTitle>Nenhuma conta de anúncios ligada</EmptyTitle>
          <EmptyDescription>{session.isAgency ? "Conecte a Meta e escolha qual conta é deste cliente." : "A agência ainda não ligou a sua conta de anúncios."}</EmptyDescription>
        </EmptyHeader>
        {session.isAgency ? <EmptyContent><Button nativeButton={false} render={<Link href="/integrations" />}>Ir para Integrações</Button></EmptyContent> : null}
      </Empty>
    );
  }

  const account = accounts.find((a) => a.id === filters.accountId) ?? accounts[0];
  let view: AdsView | null = null;
  let problem: string | null = null;
  try {
    view = await getAdsView(account, filters);
  } catch (error) {
    if (!(error instanceof MetaError)) throw error;
    problem = META_ERROR_TEXT[error.kind];
  }

  /** Mantém conta e período ao navegar entre os níveis. */
  const href = (level: { campaign?: string; adset?: string }) => {
    const qs = new URLSearchParams({ account: account.id, period: filters.period });
    if (filters.period === "custom") for (const key of ["from", "to"] as const) if (filters[key]) qs.set(key, filters[key]);
    for (const [key, value] of Object.entries(level)) if (value) qs.set(key, value);
    return `/c/${session.client.slug}/campanhas?${qs}`;
  };
  const rowHref = (row: AdRow) =>
    view?.level === "campaign" ? href({ campaign: row.id }) : view?.level === "adset" ? href({ campaign: view.campaign?.id, adset: row.id }) : null;

  return (
    <div className="space-y-4">
      <AdsFiltersBar filters={filters} accounts={accounts.map((a) => ({ value: a.id, label: a.name }))} accountId={account.id} range={view} />

      {problem ? (
        <Card role="alert"><CardContent className="flex flex-wrap items-center gap-3 text-sm"><TriangleAlert className="size-4 shrink-0 text-destructive" /> {problem} {filters.campaignId || filters.adsetId ? <Link className="text-primary hover:underline" href={href({})}>Ver todas as campanhas</Link> : null}</CardContent></Card>
      ) : null}

      {view ? (
        <>
          <nav aria-label="Nível" className="flex flex-wrap items-center gap-1 text-sm">
            {view.campaign ? <Link className="text-primary hover:underline" href={href({})}>{account.name}</Link> : <span className="font-medium">{account.name}</span>}
            {view.campaign ? <><ChevronRight className="size-4 text-muted-foreground" />{view.adset ? <Link className="text-primary hover:underline" href={href({ campaign: view.campaign.id })}>{view.campaign.name}</Link> : <span className="font-medium">{view.campaign.name}</span>}</> : null}
            {view.adset ? <><ChevronRight className="size-4 text-muted-foreground" /><span className="font-medium">{view.adset.name}</span></> : null}
          </nav>
          {view.stale ? <p role="status" className="text-sm text-muted-foreground">{META_ERROR_TEXT[view.stale]} Mostrando os últimos dados recebidos.</p> : null}
          <MetricCards totals={view.totals} currency={account.currency} />
          {view.rows.length ? <AdsTable view={view} currency={account.currency} hrefFor={rowHref} /> : <p className="rounded-xl border p-6 text-center text-sm text-muted-foreground">Nada por aqui. Itens arquivados ou excluídos na Meta não aparecem.</p>}
          <p className="text-xs text-muted-foreground">
            De {formatDateOnly(view.since)} a {formatDateOnly(view.until)}, no fuso da conta. Dados da Meta de {formatDateTime(view.fetchedAt)}, renovados a cada 15 minutos. Somente leitura.
            {view.truncated ? " A conta tem mais itens do que cabem aqui: a lista está incompleta." : ""}
          </p>
        </>
      ) : null}
    </div>
  );
}
