import type { Funnel } from "@/lib/data";

/** Percentual com uma casa (ou null quando não há base para calcular). */
export function rate(part: number, whole: number): number | null {
  if (whole <= 0) return null;
  return Math.round((Math.min(part, whole) / whole) * 1000) / 10;
}

export function funnelRates(f: Funnel) {
  return {
    /** Visualizações que viraram respostas concluídas. */
    conversion: rate(f.completes, f.views),
    /** Visualizações em que a pessoa começou a responder. */
    startRate: rate(f.starts, f.views),
    /** Quem começou e terminou. */
    completionRate: rate(f.completes, f.starts),
  };
}

export function formatRate(value: number | null): string {
  return value === null ? "—" : `${value.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
}
