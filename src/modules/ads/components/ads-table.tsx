import type { ReactNode } from "react";
import Link from "next/link";
import { ImageOff } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatNumber } from "@/lib/format";
import type { AdsView } from "../data";
import { formatDecimal, goalLabel, moneyFormatter, statusLabel, type AdRow, type Creative, type Metrics } from "../model";

type Money = ReturnType<typeof moneyFormatter>;
const COLUMNS: { label: string; title?: string; value: (m: Metrics, money: Money) => string }[] = [
  { label: "Investimento", value: (m, money) => money(m.spend) },
  { label: "Leads", title: "Leads atribuídos pela Meta, no site e em formulários nativos", value: (m) => formatNumber(m.leads) },
  { label: "CPL", title: "Custo por lead: investimento dividido pelos leads", value: (m, money) => money(m.cpl) },
  { label: "Impressões", value: (m) => formatNumber(m.impressions) },
  { label: "Alcance", title: "Pessoas diferentes que viram o anúncio (estimativa da Meta)", value: (m) => formatNumber(m.reach) },
  { label: "Frequência", title: "Quantas vezes, em média, cada pessoa viu", value: (m) => formatDecimal(m.frequency) },
  { label: "CPM", title: "Custo por mil impressões", value: (m, money) => money(m.cpm) },
  { label: "CTR", title: "Cliques (todos) dividido por impressões", value: (m) => formatDecimal(m.ctr, "%") },
  { label: "CPC", title: "Custo por clique (todos)", value: (m, money) => money(m.cpc) },
];

export function MetricCards({ totals, currency }: { totals: Metrics; currency: string }) {
  const money = moneyFormatter(currency);
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {COLUMNS.map((c) => (
        <Card key={c.label} size="sm" className="gap-1 px-4">
          <dt className="text-xs text-muted-foreground" title={c.title}>{c.label}</dt>
          <dd className="font-semibold tracking-tight whitespace-nowrap tabular-nums">{c.value(totals, money)}</dd>
        </Card>
      ))}
    </dl>
  );
}

const LEVEL_NAMES = { campaign: "Campanha", adset: "Conjunto de anúncios", ad: "Anúncio" };

export function AdsTable({ view, currency, hrefFor }: { view: AdsView; currency: string; hrefFor: (row: AdRow) => string | null }) {
  const money = moneyFormatter(currency);
  return (
    <Card className="py-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{LEVEL_NAMES[view.level]}</TableHead>
            <TableHead>Situação</TableHead>
            {view.level !== "ad" ? <TableHead className="text-right">Orçamento</TableHead> : null}
            {COLUMNS.map((c) => <TableHead key={c.label} title={c.title} className="text-right">{c.label}</TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {view.rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell><RowName row={row} href={hrefFor(row)} /></TableCell>
              <TableCell><Badge variant={row.status === "ACTIVE" ? "default" : row.status === "DISAPPROVED" || row.status === "WITH_ISSUES" ? "destructive" : "outline"}>{statusLabel(row.status)}</Badge></TableCell>
              {view.level !== "ad" ? <TableCell className="text-right tabular-nums">{row.budget ? <>{money(row.budget.amount)}<span className="block text-xs text-muted-foreground">{row.budget.period === "daily" ? "por dia" : "total"}</span></> : "—"}</TableCell> : null}
              {COLUMNS.map((c) => <TableCell key={c.label} className="text-right tabular-nums">{c.value(row.metrics, money)}</TableCell>)}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}

function RowName({ row, href }: { row: AdRow; href: string | null }) {
  const name: ReactNode = href ? <Link href={href} className="font-medium hover:text-primary hover:underline">{row.name}</Link> : <span className="font-medium">{row.name}</span>;
  return (
    <div className="flex max-w-80 min-w-48 items-center gap-3 whitespace-normal">
      {row.creative ? <CreativeImage creative={row.creative} /> : null}
      <div className="min-w-0">
        {name}
        {row.goal ? <span className="block text-xs text-muted-foreground">{goalLabel(row.goal)}</span> : null}
        {row.creative?.title ? <span className="block text-xs">{row.creative.title}</span> : null}
        {row.creative?.body ? <span className="line-clamp-2 text-xs text-muted-foreground">{row.creative.body}</span> : null}
      </div>
    </div>
  );
}

function CreativeImage({ creative }: { creative: Creative }) {
  if (!creative.imageUrl) return <span className="flex size-12 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"><ImageOff className="size-4" aria-label="Sem imagem" /></span>;
  // Endereço temporário da Meta: não passa pelo otimizador, e a Meta não recebe a página de origem.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={creative.imageUrl} alt="" width={48} height={48} loading="lazy" referrerPolicy="no-referrer" className="size-12 shrink-0 rounded-md bg-muted object-cover" />;
}
