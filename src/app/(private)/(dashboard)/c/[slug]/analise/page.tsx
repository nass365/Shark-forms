import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Megaphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireClient } from "@/lib/auth";
import { formatDateOnly, formatDateTime, formatNumber } from "@/lib/format";
import { AdsFiltersBar } from "@/modules/ads/components/ads-filters";
import { listClientAdAccounts } from "@/modules/ads/data";
import { dateRange, parseAdsFilters, todayIn } from "@/modules/ads/filters";
import { moneyFormatter } from "@/modules/ads/model";
import { CopyText, RunAnalysisButton } from "@/modules/analysis/components/run-analysis";
import { HISTORY_SIZE, listAnalyses } from "@/modules/analysis/data";
import { URL_PARAMETERS } from "@/modules/analysis/labels";

export const metadata: Metadata = { title: "Análise de campanhas" };
type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function AnalysisPage(props: Props) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
      <Analysis {...props} />
    </Suspense>
  );
}

async function Analysis({ params, searchParams }: Props) {
  const session = await requireClient((await params).slug);
  if (!session.can("ads.analyze")) notFound();
  const filters = parseAdsFilters(await searchParams);
  const [accounts, history] = await Promise.all([listClientAdAccounts(session), listAnalyses(session)]);
  const account = accounts.find((a) => a.id === filters.accountId) ?? accounts[0];
  const { slug, clientId } = session.client;

  return (
    <div className="space-y-6">
      {account ? (
        <Card>
          <CardHeader>
            <CardTitle>Nova análise</CardTitle>
            <CardDescription>Cruza o investimento da Meta com as visitas dos formulários e o andamento dos leads no CRM. Conta os leads que entraram no período e o que aconteceu com eles até agora. Nada muda nas campanhas.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-2">
            <AdsFiltersBar filters={filters} accounts={accounts.map((a) => ({ value: a.id, label: a.name }))} accountId={account.id} range={dateRange(filters, todayIn(account.timezone))} />
            <RunAnalysisButton clientId={clientId} slug={slug} input={{ account: account.id, period: filters.period, from: filters.from, to: filters.to }} />
          </CardContent>
        </Card>
      ) : (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon"><Megaphone /></EmptyMedia>
            <EmptyTitle>Nenhuma conta de anúncios ligada</EmptyTitle>
            <EmptyDescription>A análise precisa do investimento da Meta. {session.isAgency ? "Conecte a Meta e escolha qual conta é deste cliente." : "Peça à agência para ligar a conta deste cliente."}</EmptyDescription>
          </EmptyHeader>
          {session.isAgency ? <EmptyContent><Button nativeButton={false} render={<Link href="/integrations" />}>Ir para Integrações</Button></EmptyContent> : null}
        </Empty>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Para os leads serem ligados à campanha</CardTitle>
          <CardDescription>Em cada anúncio da Meta, cole isto em “Parâmetros de URL”. A Meta preenche o nome e o ID sozinha. Editar um anúncio ativo pode colocá-lo em análise de novo na Meta.</CardDescription>
        </CardHeader>
        <CardContent><CopyText text={URL_PARAMETERS} /></CardContent>
      </Card>

      <section className="space-y-3">
        <h2 className="font-heading text-lg font-semibold">Histórico</h2>
        {history.length === 0 ? <p className="rounded-xl border p-6 text-center text-sm text-muted-foreground">Nenhuma análise ainda.</p> : (
          <Card className="py-0">
            <Table>
              <TableHeader><TableRow><TableHead>Feita em</TableHead><TableHead>Período</TableHead><TableHead>Conta</TableHead><TableHead className="text-right">Leads</TableHead><TableHead className="text-right">CPL</TableHead><TableHead className="text-right">Custo por qualificado</TableHead><TableHead className="text-right">Campanhas com problema</TableHead><TableHead>Por</TableHead></TableRow></TableHeader>
              <TableBody>
                {history.map((h) => {
                  const money = moneyFormatter(h.result.currency);
                  return (
                    <TableRow key={h.id}>
                      <TableCell><Link className="font-medium text-primary hover:underline" href={`/c/${slug}/analise/${h.id}`}>{formatDateTime(h.created_at)}</Link></TableCell>
                      <TableCell>{formatDateOnly(h.since)} a {formatDateOnly(h.until)}</TableCell>
                      <TableCell>{h.account_name}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatNumber(h.result.totals.leads)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(h.result.totals.cpl)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(h.result.totals.costPerQualified)}</TableCell>
                      <TableCell className="text-right tabular-nums">{h.result.campaigns.filter((c) => c.problems.length).length} de {h.result.campaigns.length}</TableCell>
                      <TableCell>{h.author}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Card>
        )}
        {history.length === HISTORY_SIZE ? <p className="text-xs text-muted-foreground">Mostrando as {HISTORY_SIZE} mais recentes.</p> : null}
      </section>
    </div>
  );
}
