import { formatNumber } from "@/lib/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { ClientKind, LeadSource } from "@/types/database";
import type { Report, ReportGroup } from "../data";
import { formatMoney, SOURCE_LABELS, vocabulary } from "../model";

const percent = (part: number, total: number) => (total === 0 ? "—" : `${((part / total) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`);

export function ReportView({ report, kind }: { report: Report; kind: ClientKind }) {
  const words = vocabulary(kind);
  const closed = report.won + report.lost;
  const stats = [
    { label: kind === "agency" ? "Oportunidades" : "Leads recebidos", value: formatNumber(report.total), hint: `${formatNumber(report.open)} em aberto` },
    { label: words.won, value: formatNumber(report.won), hint: `${percent(report.won, report.total)} do total` },
    { label: "Taxa de fechamento", value: percent(report.won, closed), hint: "Ganhos entre os encerrados" },
    { label: "Valor ganho", value: formatMoney(report.won_value), hint: `${formatMoney(report.open_value)} em aberto` },
    { label: "Agendamentos", value: formatNumber(report.appointments.total), hint: `${formatNumber(report.appointments.done)} realizados, ${formatNumber(report.appointments.no_show)} faltas` },
  ];
  const max = Math.max(...report.stages.map((s) => s.total), 1);

  return (
    <div className="space-y-6">
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {stats.map((s) => (
          <Card key={s.label} size="sm" className="gap-1 px-4">
            <dt className="text-sm text-muted-foreground">{s.label}</dt>
            <dd className="text-xl font-semibold tracking-tight tabular-nums">{s.value}</dd>
            <dd className="text-xs text-muted-foreground">{s.hint}</dd>
          </Card>
        ))}
      </dl>
      <Card>
        <CardHeader><CardTitle>Onde estão agora</CardTitle></CardHeader>
        <CardContent>
          <ul className="space-y-3">
            {report.stages.map((s) => (
              <li key={s.label} className="grid grid-cols-[minmax(6rem,11rem)_1fr_3rem] items-center gap-3 text-sm">
                <span className="truncate">{s.label}</span>
                <span className="h-2.5 rounded-full bg-muted" aria-hidden>
                  <span className={`block h-full rounded-full ${s.kind === "won" ? "bg-success" : s.kind === "lost" ? "bg-muted-foreground/50" : "bg-primary"}`} style={{ width: `${(s.total / max) * 100}%` }} />
                </span>
                <span className="text-right tabular-nums">{formatNumber(s.total)}</span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <GroupTable title="Por campanha" rows={report.groups.campaign} words={words} />
        <GroupTable title="Por formulário" rows={report.groups.form} words={words} />
        <GroupTable title="Por origem" rows={report.groups.source?.map((g) => ({ ...g, label: SOURCE_LABELS[g.label as LeadSource] ?? g.label }))} words={words} />
        <GroupTable title="Por responsável" rows={report.groups.owner} words={words} />
        <GroupTable title="Motivos de perda" rows={report.groups.lost_reason} words={words} lost />
      </div>
    </div>
  );
}

function GroupTable({ title, rows, words, lost }: { title: string; rows?: ReportGroup[]; words: ReturnType<typeof vocabulary>; lost?: boolean }) {
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardContent>
        {!rows?.length ? (
          <p className="text-sm text-muted-foreground">Sem dados neste período.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="pb-2 font-medium">Nome</th>
                <th className="pb-2 text-right font-medium">Total</th>
                {lost ? null : <><th className="pb-2 pl-3 text-right font-medium">{words.won}</th><th className="pb-2 pl-3 text-right font-medium">Taxa</th></>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label} className="border-b last:border-0">
                  <td className="max-w-0 w-full truncate py-2 pr-2" title={r.label}>{r.label}</td>
                  <td className="py-2 text-right tabular-nums">{formatNumber(r.total)}</td>
                  {lost ? null : <><td className="py-2 pl-3 text-right tabular-nums">{formatNumber(r.won)}</td><td className="py-2 pl-3 text-right tabular-nums">{percent(r.won, r.total)}</td></>}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}
