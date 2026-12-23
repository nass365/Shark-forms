import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ExternalLink, Radar, Settings2 } from "lucide-react";
import { PageHeader } from "@/components/app/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { requireAgency } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ResearchButton, StopButton } from "@/modules/prospecting/components/controls";
import { channels, getProspecting, VIEWS, type View } from "@/modules/prospecting/data";
import { mapsUrl, type Strategy } from "@/modules/prospecting/model";

export const metadata: Metadata = { title: "Prospecção" };
/** A pesquisa consulta o Google e visita os sites. */
export const maxDuration = 60;
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function ProspectingPage(props: Props) {
  return (
    <div className="space-y-6">
      <PageHeader title="Prospecção" description="O agente encontra e avalia clínicas de estética. Você faz a primeira ligação; depois da autorização, ele conversa e marca a reunião." />
      <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}><Prospecting {...props} /></Suspense>
    </div>
  );
}

async function Prospecting({ searchParams }: Props) {
  const session = await requireAgency();
  const { ver } = await searchParams;
  const view: View = typeof ver === "string" && Object.hasOwn(VIEWS, ver) ? (ver as View) : "contato";
  const { settings, summary, rows, total } = await getProspecting(session, view);
  const on = channels();
  const count = (v: View) => VIEWS[v].statuses.reduce((sum, s) => sum + (summary.by_status[s] ?? 0), 0);
  const missing = [!on.google && "Google (pesquisa)", !on.whatsapp && "WhatsApp", on.whatsapp && !on.template && "modelo do WhatsApp (primeira mensagem)", !on.email && "e-mail"].filter(Boolean);
  const state = settings.stopped_at ? `Parada desde ${formatDateTime(settings.stopped_at)}` : settings.enabled ? "Ligada" : "Desligada";

  return (
    <>
      <Card><CardContent className="flex flex-wrap items-center justify-between gap-4">
        <dl className="grid grid-cols-2 gap-x-8 gap-y-3 text-sm sm:grid-cols-4">
          <div><dt className="text-muted-foreground">Situação</dt><dd className="font-medium">{state}</dd></div>
          <div><dt className="text-muted-foreground">Qualificadas hoje</dt><dd className="font-medium tabular-nums">{summary.qualified_today} de {settings.daily_target}</dd></div>
          <div><dt className="text-muted-foreground">Consultas hoje</dt><dd className="font-medium tabular-nums">{summary.searches_today} de {settings.searches_per_day}</dd></div>
          <div><dt className="text-muted-foreground">Consultas em 31 dias</dt><dd className="font-medium tabular-nums">{summary.searches_month} de 900</dd></div>
        </dl>
        <div className="flex flex-wrap gap-2">
          <ResearchButton disabled={!on.google || !settings.enabled || !!settings.stopped_at} />
          <Button variant="outline" nativeButton={false} render={<Link href="/prospecting/regras" />}><Settings2 /> Regras</Button>
          <StopButton stopped={!!settings.stopped_at} />
        </div>
        {missing.length ? <p className="w-full text-sm text-muted-foreground">Ainda sem configuração na hospedagem: {missing.join(", ")}.</p> : null}
      </CardContent></Card>

      <nav aria-label="Situação das clínicas" className="flex gap-1 overflow-x-auto border-b">
        {(Object.keys(VIEWS) as View[]).map((v) => (
          <Link key={v} href={`/prospecting?ver=${v}`} aria-current={v === view ? "page" : undefined} className={cn("border-b-2 border-transparent px-3 py-2 text-sm whitespace-nowrap text-muted-foreground hover:text-foreground", v === view && "border-primary text-foreground")}>{VIEWS[v].label} <span className="tabular-nums">{count(v)}</span></Link>
        ))}
      </nav>

      {rows.length === 0 ? (
        <Empty className="border"><EmptyHeader><EmptyMedia variant="icon"><Radar /></EmptyMedia><EmptyTitle>Nenhuma clínica aqui</EmptyTitle><EmptyDescription>{view === "contato" ? (settings.enabled ? "As próximas aparecem depois da pesquisa." : "Ligue a prospecção em Regras para começar.") : "Quando houver, elas aparecem nesta lista."}</EmptyDescription></EmptyHeader></Empty>
      ) : (
        <ul className="space-y-3">
          {rows.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
              {view === "sem-site" ? (
                <><span className="text-sm"><span className="font-medium">Clínica em {p.city}, {p.uf}</span><span className="block text-muted-foreground">Os termos do Google não permitem guardar nome e telefone. Veja a ficha no Maps.</span></span>
                  <Button size="sm" variant="outline" nativeButton={false} render={<a href={mapsUrl(p.place_id!)} target="_blank" rel="noreferrer" />}><ExternalLink /> Abrir no Google Maps</Button></>
              ) : (
                <><span className="min-w-0 text-sm"><Link href={`/prospecting/${p.id}`} className="font-medium hover:underline">{p.name}</Link>{p.tier ? <Badge variant="outline" className="ml-2">Grupo {p.tier} · {p.score}</Badge> : null}
                  <span className="block text-muted-foreground">{[p.city && `${p.city}, ${p.uf}`, p.human_reason ?? (p.strategy as Partial<Strategy>).angle].filter(Boolean).join(" · ")}</span></span>
                  <Button size="sm" variant={view === "contato" ? "default" : "outline"} nativeButton={false} render={<Link href={`/prospecting/${p.id}`} />}>{view === "contato" ? "Preparar ligação" : "Abrir"}</Button></>
              )}
            </li>
          ))}
        </ul>
      )}
      {total > rows.length ? <p className="text-sm text-muted-foreground">Mostrando as {rows.length} de maior nota.</p> : null}
    </>
  );
}
