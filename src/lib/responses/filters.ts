import { z } from "zod";
import { APP_UTC_OFFSET, todayInAppZone } from "@/lib/format";
import type { ResponseStatus } from "@/types/database";

/**
 * Filtros da página de respostas, lidos da URL. Compartilhados entre a página,
 * a exportação CSV e os componentes de filtro, para que exportar devolva
 * exatamente o que está na tela.
 */

export const PERIODS = [
  { value: "all", label: "Todo o período" },
  { value: "today", label: "Hoje" },
  { value: "7d", label: "Últimos 7 dias" },
  { value: "30d", label: "Últimos 30 dias" },
  { value: "90d", label: "Últimos 90 dias" },
  { value: "custom", label: "Personalizado" },
] as const;
export type PeriodKey = (typeof PERIODS)[number]["value"];

const PRESET_DAYS: Partial<Record<PeriodKey, number>> = { today: 0, "7d": 6, "30d": 29, "90d": 89 };

export type ResponseFilters = {
  formId?: string;
  status?: ResponseStatus;
  period: PeriodKey;
  /** Datas inclusivas (YYYY-MM-DD) no fuso do app. */
  from?: string;
  to?: string;
};

type RawParams = Record<string, string | string[] | undefined>;

const uuid = z.uuid();
const isoDate = z.iso.date();

function single(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export function shiftDate(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function parseResponseFilters(params: RawParams, today = todayInAppZone()): ResponseFilters {
  const form = single(params.form);
  const status = single(params.status);
  const periodRaw = single(params.period);
  const period = (PERIODS.some((p) => p.value === periodRaw) ? periodRaw : "all") as PeriodKey;

  const filters: ResponseFilters = {
    formId: form && uuid.safeParse(form).success ? form : undefined,
    status: status === "completed" || status === "in_progress" ? status : undefined,
    period,
  };

  const days = PRESET_DAYS[period];
  if (days !== undefined) {
    filters.from = shiftDate(today, -days);
    filters.to = today;
  } else if (period === "custom") {
    const from = single(params.from);
    const to = single(params.to);
    filters.from = from && isoDate.safeParse(from).success ? from : undefined;
    filters.to = to && isoDate.safeParse(to).success ? to : undefined;
    if (filters.from && filters.to && filters.from > filters.to) [filters.from, filters.to] = [filters.to, filters.from];
  }
  return filters;
}

/** Limites em ISO para consultar created_at: [gte, lt). */
export function dateBounds(filters: Pick<ResponseFilters, "from" | "to">): { gte?: string; lt?: string } {
  return {
    gte: filters.from ? `${filters.from}T00:00:00${APP_UTC_OFFSET}` : undefined,
    lt: filters.to ? `${shiftDate(filters.to, 1)}T00:00:00${APP_UTC_OFFSET}` : undefined,
  };
}

/** Query string equivalente aos filtros (para links de exportação). */
export function filtersToSearch(filters: ResponseFilters): string {
  const qs = new URLSearchParams();
  if (filters.formId) qs.set("form", filters.formId);
  if (filters.status) qs.set("status", filters.status);
  if (filters.period !== "all") qs.set("period", filters.period);
  if (filters.period === "custom") {
    if (filters.from) qs.set("from", filters.from);
    if (filters.to) qs.set("to", filters.to);
  }
  return qs.toString();
}
