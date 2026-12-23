import type { ReactNode } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateOnly, formatDateTime, formatNumber } from "@/lib/format";
import { moneyFormatter } from "@/modules/ads/model";
import type { StoredAnalysis } from "../data";
import { percent, type CampaignAnalysis, type CampaignMetrics } from "../engine";
import { CONFIDENCE_LABELS, VERDICTS } from "../labels";

export function MetricsGrid({ metrics: m, currency }: { metrics: CampaignMetrics; currency: string }) {
  const money = moneyFormatter(currency);
  const items: [string, string][] = [
    ["Investimento", money(m.spend)],
    ["Leads no CRM", formatNumber(m.leads)],
    ["CPL", money(m.cpl)],
    ["Conversão do formulário", percent(m.formRate)],
    ["Qualificados", formatNumber(m.qualified)],
    ["Taxa de qualificação", percent(m.qualificationRate)],
    ["Custo por qualificado", money(m.costPerQualified)],
    ["Agendamentos", formatNumber(m.scheduled)],
    ["Custo por agendamento", money(m.costPerScheduled)],
    ["Conversões", formatNumber(m.won)],
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 lg:grid-cols-5">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="font-semibold tracking-tight tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

type Past = { analysis: StoredAnalysis; campaign: CampaignAnalysis };

export function CampaignReport({ campaign: c, currency, past, slug }: { campaign: CampaignAnalysis; currency: string; past: Past[]; slug: string }) {
  const evidence = new Map(c.evidence.map((e) => [e.id, e]));
  return (
    <Card id={`campanha-${c.id}`} className="scroll-mt-4">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 break-words">{c.name}</span>
          <Badge variant={VERDICTS[c.verdict].variant}>{VERDICTS[c.verdict].label}</Badge>
          <Badge variant="outline">{CONFIDENCE_LABELS[c.confidence.level]}</Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-6 text-sm">
        <MetricsGrid metrics={c.metrics} currency={currency} />
        <Section title="Diagnóstico">{c.diagnosis.map((d) => <p key={d}>{d}</p>)}</Section>

        <Section title="Problemas identificados">
          {c.problems.length === 0 ? <p className="text-muted-foreground">{c.verdict === "inconclusive" ? "Nenhum que os dados atuais permitam afirmar." : "Nenhum nos critérios avaliados."}</p> : (
            <ul className="space-y-3">
              {c.problems.map((p) => (
                <li key={p.id} className="border-l-2 border-destructive/60 pl-3">
                  <p>{p.text}</p>
                  <p className="text-xs text-muted-foreground">Evidências: {p.evidence.flatMap((id) => evidence.get(id) ?? []).map((e) => `${e.label}: ${e.value}`).join(" · ")}</p>
                </li>
              ))}
            </ul>
          )}
        </Section>

        {c.causes.length ? (
          <Section title="Possíveis causas" note="São hipóteses. Os dados não provam a causa: confira antes de agir.">
            <ul className="space-y-3">
              {c.causes.map((x) => (
                <li key={x.problem + x.hypothesis} className="border-l-2 border-dashed pl-3">
                  <p>{x.hypothesis}</p>
                  <p className="text-xs text-muted-foreground">Como verificar: {x.check}</p>
                </li>
              ))}
            </ul>
          </Section>
        ) : null}

        {c.recommendations.length ? (
          <Section title="Recomendações e impacto esperado" note="O impacto é uma conta com os números deste período, não uma previsão.">
            <ol className="space-y-3">
              {c.recommendations.map((r) => (
                <li key={r.action} className="border-l-2 border-primary pl-3">
                  <p className="font-medium">{r.action}</p>
                  <p className="text-xs text-muted-foreground">Impacto: {r.impact}</p>
                </li>
              ))}
            </ol>
          </Section>
        ) : null}

        <Section title={CONFIDENCE_LABELS[c.confidence.level]}>
          <ul className="list-disc space-y-1 pl-5">{c.confidence.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        </Section>

        <details>
          <summary className="cursor-pointer font-medium">Todas as evidências ({c.evidence.length})</summary>
          <Table className="mt-2">
            <TableHeader><TableRow><TableHead>Dado</TableHead><TableHead className="text-right">Valor</TableHead><TableHead>Fonte</TableHead></TableRow></TableHeader>
            <TableBody>{c.evidence.map((e) => <TableRow key={e.id}><TableCell className="whitespace-normal">{e.label}</TableCell><TableCell className="text-right tabular-nums">{e.value}</TableCell><TableCell className="text-muted-foreground">{e.source}</TableCell></TableRow>)}</TableBody>
          </Table>
        </details>

        {past.length ? (
          <details>
            <summary className="cursor-pointer font-medium">Outras análises desta campanha ({past.length})</summary>
            <Table className="mt-2">
              <TableHeader><TableRow><TableHead>Feita em</TableHead><TableHead>Período</TableHead><TableHead className="text-right">Qualificação</TableHead><TableHead className="text-right">Custo por qualificado</TableHead><TableHead>Resultado</TableHead></TableRow></TableHeader>
              <TableBody>
                {past.map(({ analysis: a, campaign: p }) => (
                  <TableRow key={a.id}>
                    <TableCell><Link className="text-primary hover:underline" href={`/c/${slug}/analise/${a.id}#campanha-${c.id}`}>{formatDateTime(a.created_at)}</Link></TableCell>
                    <TableCell>{formatDateOnly(a.since)} a {formatDateOnly(a.until)}</TableCell>
                    <TableCell className="text-right tabular-nums">{percent(p.metrics.qualificationRate)}</TableCell>
                    <TableCell className="text-right tabular-nums">{moneyFormatter(a.result.currency)(p.metrics.costPerQualified)}</TableCell>
                    <TableCell>{VERDICTS[p.verdict].label}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </details>
        ) : null}
      </CardContent>
    </Card>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="font-heading font-semibold">{title}</h3>
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
      {children}
    </section>
  );
}
