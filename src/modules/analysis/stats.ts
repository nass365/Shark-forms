/** Estatística mínima para não tratar acaso como tendência. */

/** 95% de confiança. */
export const SIGNIFICANT = 1.96;
const MIN_SAMPLE = 20;

/** Compara duas taxas (a de n, b de m). Positivo: a primeira é maior. null: amostra pequena demais. */
export function compareRates(a: number, n: number, b: number, m: number): number | null {
  if (n < MIN_SAMPLE || m < MIN_SAMPLE || a + b < 5) return null;
  const p = (a + b) / (n + m);
  const error = Math.sqrt(p * (1 - p) * (1 / n + 1 / m));
  return error === 0 ? 0 : (a / n - b / m) / error;
}

/**
 * Compara quantos resultados cada real trouxe. Positivo: a primeira rende mais
 * (custo menor). Condicionada ao total, a primeira recebe em média s/(s+S) dele.
 */
export function compareYield(count: number, spend: number, otherCount: number, otherSpend: number): number | null {
  const n = count + otherCount;
  if (spend <= 0 || otherSpend <= 0 || n < 10) return null;
  const p = spend / (spend + otherSpend);
  return (count - n * p) / Math.sqrt(n * p * (1 - p));
}

/** Faixa provável (Wilson, 95%) de uma taxa observada em n casos. */
export function likelyRange(k: number, n: number): [number, number] {
  const z2 = SIGNIFICANT ** 2;
  const p = k / n;
  const center = p + z2 / (2 * n);
  const spread = SIGNIFICANT * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
  return [Math.max(0, (center - spread) / (1 + z2 / n)), Math.min(1, (center + spread) / (1 + z2 / n))];
}
