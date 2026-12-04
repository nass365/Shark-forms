import { CheckCircle2, Eye, MousePointerClick, TrendingUp } from "lucide-react";
import type { Funnel } from "@/lib/data";
import { formatNumber } from "@/lib/format";
import { formatRate, funnelRates } from "@/lib/responses/funnel";
import { Card } from "@/components/ui/card";

/**
 * Funil: visualização → início → conclusão. Dados do próprio app (form_events),
 * independentes do Meta Pixel e do consentimento de cookies.
 */
export function FunnelStats({ funnel }: { funnel: Funnel }) {
  const rates = funnelRates(funnel);
  const max = Math.max(funnel.views, funnel.starts, funnel.completes, 1);

  const steps = [
    {
      label: "Visualizações",
      value: funnel.views,
      icon: Eye,
      hint: "Formulário exibido (uma por sessão)",
      bar: "bg-sky-500",
    },
    {
      label: "Inícios",
      value: funnel.starts,
      icon: MousePointerClick,
      hint: rates.startRate === null ? "Primeira interação" : `${formatRate(rates.startRate)} de quem visualizou`,
      bar: "bg-violet-500",
    },
    {
      label: "Concluídos",
      value: funnel.completes,
      icon: CheckCircle2,
      hint: rates.completionRate === null ? "Respostas enviadas" : `${formatRate(rates.completionRate)} de quem começou`,
      bar: "bg-emerald-500",
    },
  ];

  return (
    <section aria-label="Analytics do formulário" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {steps.map((s) => (
        <Card key={s.label} size="sm" className="gap-2 px-4">
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            {s.label}
            <s.icon className="size-4" />
          </div>
          <p className="text-2xl font-semibold tracking-tight tabular-nums">{formatNumber(s.value)}</p>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div className={`h-full rounded-full ${s.bar}`} style={{ width: `${(s.value / max) * 100}%` }} />
          </div>
          <p className="text-xs text-muted-foreground">{s.hint}</p>
        </Card>
      ))}
      <Card size="sm" className="gap-2 border-primary/30 bg-primary/5 px-4">
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          Taxa de conversão
          <TrendingUp className="size-4" />
        </div>
        <p className="text-2xl font-semibold tracking-tight tabular-nums">{formatRate(rates.conversion)}</p>
        <p className="text-xs text-muted-foreground">Concluídos ÷ visualizações</p>
      </Card>
    </section>
  );
}
