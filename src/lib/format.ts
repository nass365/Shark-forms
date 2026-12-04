import { formatDistanceToNowStrict } from "date-fns";
import { ptBR } from "date-fns/locale";

/**
 * Fuso usado para exibir datas e interpretar filtros de período. Fixo para que
 * servidor (UTC na hospedagem) e navegador mostrem o mesmo horário.
 */
export const APP_TIME_ZONE = "America/Sao_Paulo";
/** Deslocamento de APP_TIME_ZONE (sem horário de verão desde 2019). */
export const APP_UTC_OFFSET = "-03:00";

const dateTimeFormat = new Intl.DateTimeFormat("pt-BR", {
  timeZone: APP_TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const dateOnlyFormat = new Intl.DateTimeFormat("pt-BR", {
  timeZone: APP_TIME_ZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

export function formatRelative(iso: string): string {
  return formatDistanceToNowStrict(new Date(iso), { addSuffix: true, locale: ptBR });
}

/** "03/12/2026 às 14:05" no fuso do app. */
export function formatDateTime(iso: string): string {
  const parts = Object.fromEntries(dateTimeFormat.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return `${parts.day}/${parts.month}/${parts.year} às ${parts.hour}:${parts.minute}`;
}

/** "2026-12-03" (data sem horário) → "03/12/2026". */
export function formatDateOnly(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  return dateOnlyFormat.format(new Date(value));
}

/** Data de hoje (YYYY-MM-DD) no fuso do app. */
export function todayInAppZone(now = new Date()): string {
  const parts = Object.fromEntries(dateOnlyFormat.formatToParts(now).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat("pt-BR").format(n);
}

export function plural(n: number, one: string, many: string): string {
  return `${formatNumber(n)} ${n === 1 ? one : many}`;
}
