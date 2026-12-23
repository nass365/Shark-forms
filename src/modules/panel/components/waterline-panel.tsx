import { TriangleAlert } from "lucide-react";
import { formatDateOnly, formatDateTime, formatNumber, plural } from "@/lib/format";
import { cn } from "@/lib/utils";
import { META_ERROR_TEXT } from "@/modules/ads/messages";
import { moneyFormatter } from "@/modules/ads/model";
import { formatMoney } from "@/modules/crm/model";
import type { AdsSummary } from "../data";
import { costPer, lowCoverage, toSeries, type ClientNumbers } from "../metrics";
import { WaterChart, Waterline } from "./water-chart";

type Numbers = Pick<ClientNumbers, "leads" | "qualified" | "won" | "won_value_cents" | "days">;
type Figure = { label: string; value: string; hint: string };

export function addNumbers(clients: ClientNumbers[]): Numbers {
  const sum = (pick: (c: ClientNumbers) => number) => clients.reduce((t, c) => t + pick(c), 0);
  return { leads: sum((c) => c.leads), qualified: sum((c) => c.qualified), won: sum((c) => c.won), won_value_cents: sum((c) => c.won_value_cents), days: clients.flatMap((c) => c.days) };
}

/**
 * Acima da linha, o que todo relatório mostra. Abaixo, o que decide. Cada número
 * de baixo é o par do que está em cima dele.
 */
export function WaterlinePanel({ numbers, ads, since, until, showAds }: { numbers: Numbers; ads: AdsSummary; since: string; until: string; showAds: boolean }) {
  const [main, ...others] = ads.totals;
  const money = moneyFormatter(main?.currency ?? "BRL");
  const share = numbers.leads > 0 ? Math.round((numbers.qualified / numbers.leads) * 100) : null;
  const spendHint = ads.accounts === 0 ? "Nenhuma conta da Meta ligada" : main ? plural(ads.accounts - ads.problems.length, "conta da Meta", "contas da Meta") : "Sem campanhas na Meta";
  const fromAds = plural(main?.leads ?? 0, "lead de anúncio", "leads de anúncios");

  const above: Figure[] = [
    ...(showAds ? [{ label: "Investimento em anúncios", value: main ? money(main.spend) : "—", hint: spendHint }] : []),
    { label: "Leads gerados", value: formatNumber(numbers.leads), hint: showAds && main ? `${formatNumber(main.leads)} de anúncios` : "De todas as origens" },
    ...(showAds ? [{ label: "CPL médio", value: money(main ? costPer(main.spend, main.leads) : null), hint: main ? `Investimento ÷ ${fromAds}` : "Precisa de campanhas da Meta" }] : []),
  ];
  const below: Figure[] = [
    ...(showAds ? [{ label: "Vendas registradas", value: formatMoney(numbers.won_value_cents), hint: plural(numbers.won, "lead convertido", "leads convertidos") }] : []),
    { label: "Leads qualificados", value: formatNumber(numbers.qualified), hint: share === null ? "Sem leads no período" : `${share}% dos leads` },
    showAds
      ? { label: "Custo por lead qualificado", value: money(main ? costPer(main.spend, main.qualified) : null), hint: main ? `Investimento ÷ ${plural(main.qualified, "qualificado de anúncio", "qualificados de anúncios")}` : "Precisa de campanhas da Meta" }
      : { label: "Vendas registradas", value: formatMoney(numbers.won_value_cents), hint: plural(numbers.won, "lead convertido", "leads convertidos") },
  ];
  const series = toSeries(numbers.days, since, until);
  const coverage = showAds && main ? lowCoverage(main) : null;
  const notes = [
    ...others.map((t) => `Fora da soma, em outra moeda: ${moneyFormatter(t.currency)(t.spend)} investidos, ${plural(t.leads, "lead", "leads")}.`),
    ...(coverage !== null ? [`Só ${Math.round(coverage * 100)}% dos leads informados pela Meta foram encontrados no CRM com a campanha. Os custos reais podem ser menores.`] : []),
    ...ads.problems.map((p) => `${p.name} ficou fora da soma. ${META_ERROR_TEXT[p.kind]}`),
    ...(ads.partial.length ? [`Dados incompletos ou desatualizados em: ${ads.partial.join(", ")}.`] : []),
  ];

  return (
    <section aria-label="Resultado do período" className="space-y-3">
      <div className="overflow-hidden rounded-2xl border bg-card">
        <Figures items={above} className="px-5 pt-6 sm:px-8" hintClass="text-muted-foreground" />
        {numbers.leads > 0 ? (
          <div className="mt-4">
            <p className="flex items-center gap-2 px-5 text-xs text-muted-foreground sm:px-8"><span className="size-2 rounded-full bg-primary" aria-hidden />Leads por {series.unit}</p>
            <WaterChart series={series} />
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 -mt-px bg-abyss px-5 pb-4 text-xs text-on-abyss/75 tabular-nums sm:px-8">
              <span>{formatDateOnly(since)}</span>
              <span className="flex items-center gap-2 max-sm:order-first max-sm:w-full"><span className="size-2 rounded-full bg-chart-2" aria-hidden />Quantos deles qualificaram</span>
              <span>{formatDateOnly(until)}</span>
            </div>
          </div>
        ) : (
          <div className="pt-8"><p className="px-5 pb-8 text-sm text-muted-foreground sm:px-8">Nenhum lead chegou neste período.</p><Waterline /></div>
        )}
        <Figures items={below} className="-mt-px bg-abyss px-5 pt-3 pb-7 text-on-abyss sm:px-8" hintClass="text-on-abyss/75" />
      </div>

      {notes.length ? <ul className="space-y-1.5 text-sm">{notes.map((n) => <li key={n} className="flex gap-2"><TriangleAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />{n}</li>)}</ul> : null}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 text-xs text-muted-foreground">
        <p>Conta os leads que chegaram de {formatDateOnly(since)} a {formatDateOnly(until)} e a situação deles hoje.{ads.fetchedAt ? ` Dados da Meta de ${formatDateTime(ads.fetchedAt)}.` : ""}</p>
        {numbers.leads > 0 ? (
          <details className="group open:w-full">
            <summary className="cursor-pointer underline-offset-4 hover:underline">Ver os números por {series.unit}</summary>
            <div className="mt-3 max-h-72 overflow-y-auto rounded-lg border bg-card">
              <table className="w-full text-sm tabular-nums">
                <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="px-4 py-2 font-medium">Data</th><th className="px-4 py-2 text-right font-medium">Leads</th><th className="px-4 py-2 text-right font-medium">Qualificados</th></tr></thead>
                <tbody>{series.buckets.filter((b) => b.leads > 0).map((b) => <tr key={b.from} className="border-b last:border-0"><td className="px-4 py-1.5">{b.from === b.to ? formatDateOnly(b.from) : `${formatDateOnly(b.from)} a ${formatDateOnly(b.to)}`}</td><td className="px-4 py-1.5 text-right">{formatNumber(b.leads)}</td><td className="px-4 py-1.5 text-right">{formatNumber(b.qualified)}</td></tr>)}</tbody>
              </table>
            </div>
          </details>
        ) : null}
      </div>
    </section>
  );
}

function Figures({ items, className, hintClass }: { items: Figure[]; className?: string; hintClass: string }) {
  return (
    <dl className={cn("grid gap-x-8 gap-y-5", items.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2", className)}>
      {items.map((f) => (
        <div key={f.label} className="grid grid-cols-[1fr_auto] items-baseline gap-x-4 sm:block">
          <dt className="text-sm font-medium">{f.label}</dt>
          <dd className="text-2xl font-semibold tracking-tight whitespace-nowrap sm:mt-1 sm:text-3xl">{f.value}</dd>
          <dd className={cn("col-span-2 text-xs sm:mt-1", hintClass)}>{f.hint}</dd>
        </div>
      ))}
    </dl>
  );
}
