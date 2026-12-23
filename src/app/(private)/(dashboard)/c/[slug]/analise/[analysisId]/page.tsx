import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { z } from "zod";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { requireClient } from "@/lib/auth";
import { formatDateOnly, formatDateTime, plural } from "@/lib/format";
import { CampaignReport, MetricsGrid } from "@/modules/analysis/components/campaign-report";
import { getAnalysis, listAnalyses } from "@/modules/analysis/data";

export const metadata: Metadata = { title: "Resultado da análise" };
type Props = { params: Promise<{ slug: string; analysisId: string }> };

export default function AnalysisResultPage(props: Props) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
      <Result {...props} />
    </Suspense>
  );
}

async function Result({ params }: Props) {
  const { slug, analysisId } = await params;
  const session = await requireClient(slug);
  if (!session.can("ads.analyze") || !z.uuid().safeParse(analysisId).success) notFound();
  const [analysis, history] = await Promise.all([getAnalysis(session, analysisId), listAnalyses(session)]);
  if (!analysis) notFound();
  const { result } = analysis;
  const loose = result.unmatched.reduce((t, u) => t + u.leads, 0);

  return (
    <div className="space-y-6">
      <Link href={`/c/${slug}/analise`} className="inline-flex items-center gap-1 text-sm text-primary hover:underline"><ArrowLeft className="size-4" /> Todas as análises</Link>
      <Card>
        <CardHeader>
          <CardTitle>{analysis.account_name}, de {formatDateOnly(analysis.since)} a {formatDateOnly(analysis.until)}</CardTitle>
          <CardDescription>Feita em {formatDateTime(analysis.created_at)} por {analysis.author}. O resultado fica como estava nesse momento.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <MetricsGrid metrics={result.totals} currency={result.currency} />
          {loose || result.withoutCampaign ? (
            <div className="border-t pt-3 text-sm text-muted-foreground">
              <p>Fora desta conta: {plural(result.withoutCampaign, "lead sem campanha anotada", "leads sem campanha anotada")} e {plural(loose, "lead", "leads")} com campanha que não existe nesta conta.</p>
              {loose ? <p>Campanhas não encontradas: {result.unmatched.slice(0, 10).map((u) => `${u.label} (${u.leads})`).join(", ")}.</p> : null}
            </div>
          ) : null}
        </CardContent>
      </Card>
      {result.campaigns.length === 0 ? <p className="rounded-xl border p-6 text-center text-sm text-muted-foreground">Nenhuma campanha teve investimento ou leads neste período.</p> : null}
      {result.campaigns.map((c) => (
        <CampaignReport
          key={c.id}
          campaign={c}
          currency={result.currency}
          slug={slug}
          past={history.filter((h) => h.id !== analysis.id).flatMap((h) => { const p = h.result.campaigns.find((x) => x.id === c.id); return p ? [{ analysis: h, campaign: p }] : []; })}
        />
      ))}
    </div>
  );
}
