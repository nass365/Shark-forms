import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Megaphone, Settings2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { requireClient } from "@/lib/auth";
import { formatDateOnly, formatDateTime } from "@/lib/format";
import { HistoryList, ProposalCard } from "@/modules/optimizer/components/action-views";
import { EvaluateButton, StopButton } from "@/modules/optimizer/components/controls";
import { getOptimizer, HISTORY_SIZE } from "@/modules/optimizer/data";
import { MODES } from "@/modules/optimizer/model";

export const metadata: Metadata = { title: "Otimização" };
/** A avaliação consulta a Meta e o banco: precisa de mais que o padrão. */
export const maxDuration = 60;
type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function OptimizerPage(props: Props) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
      <Optimizer {...props} />
    </Suspense>
  );
}

async function Optimizer({ params, searchParams }: Props) {
  const session = await requireClient((await params).slug);
  if (!session.can("ads.analyze")) notFound();
  const { conta } = await searchParams;
  const data = await getOptimizer(session, typeof conta === "string" ? conta : undefined);
  const { slug, clientId } = session.client;
  const { account, settings, stop } = data;
  const canDecide = session.can("ads.approve");
  const mode = MODES.find((m) => m.value === settings.mode)!;
  const now = new Date().getTime();
  const mine = data.open.filter((a) => a.ad_account_id === account?.id);
  const executable = mine.filter((a) => a.after);
  const advice = mine.filter((a) => !a.after);
  const reason = stop ? "A parada de emergência está ligada."
    : !data.saved ? "Salve as regras deste cliente antes de aprovar."
    : settings.mode === "observe" ? "No modo Observação nada é executado."
    : !data.writesEnabled ? "A execução está desligada na hospedagem (META_WRITE_ENABLED)."
    : !data.canWrite ? "A conexão com a Meta é só de leitura. Para executar, conecte com permissão de edição em Integrações." : null;
  const canResume = stop?.scope === "client" && session.can("ads.rules");

  if (!account) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon"><Megaphone /></EmptyMedia>
          <EmptyTitle>Nenhuma conta de anúncios ligada</EmptyTitle>
          <EmptyDescription>{session.isAgency ? "Conecte a Meta e escolha qual conta é deste cliente." : "Peça à agência para ligar a conta deste cliente."}</EmptyDescription>
        </EmptyHeader>
        {session.isAgency ? <EmptyContent><Button nativeButton={false} render={<Link href="/integrations" />}>Ir para Integrações</Button></EmptyContent> : null}
      </Empty>
    );
  }

  return (
    <div className="space-y-8">
      <Card className={stop ? "border-destructive/60" : undefined}>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">{stop ? "Parada de emergência ligada" : `Modo ${mode.label}`}{settings.mode === "autonomy" && !stop ? <Badge>Automático</Badge> : null}</CardTitle>
          <CardDescription>
            {stop ? `Nada é alterado na Meta. ${stop.scope === "global" ? "Vale para todos os clientes; a agência religa em Integrações." : ""} Ligada por ${stop.by} em ${formatDateTime(stop.at)}.` : mode.hint}
          </CardDescription>
          <CardAction>{stop ? (canResume ? <StopButton clientId={clientId} stopped /> : null) : canDecide ? <StopButton clientId={clientId} stopped={false} /> : null}</CardAction>
        </CardHeader>
        <CardContent className="space-y-3">
          {data.accounts.length > 1 ? (
            <nav aria-label="Conta de anúncios" className="flex flex-wrap gap-2">
              {data.accounts.map((a) => <Button key={a.id} size="sm" variant={a.id === account.id ? "secondary" : "ghost"} nativeButton={false} render={<Link href={`/c/${slug}/otimizacao?conta=${a.id}`} aria-current={a.id === account.id ? "page" : undefined} />}>{a.name}</Button>)}
            </nav>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <EvaluateButton clientId={clientId} accountId={account.id} />
            {session.can("ads.rules") ? <Button variant="outline" nativeButton={false} render={<Link href={`/c/${slug}/otimizacao/regras?conta=${account.id}`} />}><Settings2 /> Regras e limites</Button> : null}
          </div>
          <p className="text-xs text-muted-foreground">
            {data.lastRun ? `Última avaliação: ${formatDateTime(data.lastRun.created_at)}${data.lastRun.since && data.lastRun.until ? `, com dados de ${formatDateOnly(data.lastRun.since)} a ${formatDateOnly(data.lastRun.until)}` : ""}.` : "Ainda não avaliada."} Avaliar só lê a Meta.
          </p>
          {data.lastRun?.error ? <p role="alert" className="text-sm text-destructive">A última avaliação falhou: {data.lastRun.error}</p> : null}
          {Array.isArray(data.lastRun?.notes) && data.lastRun.notes.length ? <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">{data.lastRun.notes.map((n) => <li key={String(n)}>{String(n)}</li>)}</ul> : null}
        </CardContent>
      </Card>

      <section className="space-y-3">
        <h2 className="font-heading text-lg font-semibold">Alterações propostas ({executable.length})</h2>
        {reason && executable.length ? <p className="rounded-xl border p-4 text-sm">{reason}</p> : null}
        {executable.length ? executable.map((a) => <ProposalCard key={a.id} action={a} clientId={clientId} canDecide={canDecide} blocked={reason !== null} />) : <p className="rounded-xl border p-6 text-center text-sm text-muted-foreground">Nenhuma alteração esperando decisão.</p>}
      </section>

      <section className="space-y-3">
        <h2 className="font-heading text-lg font-semibold">Recomendações para a equipe ({advice.length})</h2>
        <p className="text-sm text-muted-foreground">Dependem de uma pessoa fazer. O sistema não executa nenhuma delas.</p>
        {advice.map((a) => <ProposalCard key={a.id} action={a} clientId={clientId} canDecide={canDecide} blocked={false} />)}
      </section>

      <section className="space-y-3">
        <h2 className="font-heading text-lg font-semibold">Histórico de decisões</h2>
        {data.history.length ? <HistoryList actions={data.history} clientId={clientId} canDecide={canDecide} stopped={stop !== null} now={now} /> : <p className="rounded-xl border p-6 text-center text-sm text-muted-foreground">Nenhuma decisão ainda.</p>}
        {data.history.length === HISTORY_SIZE ? <p className="text-xs text-muted-foreground">Mostrando as {HISTORY_SIZE} mais recentes. As anteriores continuam guardadas.</p> : null}
      </section>
    </div>
  );
}
