import { z } from "zod";
import { shiftDate } from "@/lib/responses/filters";
import { isMetaId } from "./model";

export const ADS_PERIODS = [
  { value: "today", label: "Hoje" },
  { value: "yesterday", label: "Ontem" },
  { value: "7d", label: "Últimos 7 dias" },
  { value: "30d", label: "Últimos 30 dias" },
  { value: "90d", label: "Últimos 90 dias" },
  { value: "month", label: "Este mês" },
  { value: "custom", label: "Personalizado" },
] as const;
export type AdsPeriod = (typeof ADS_PERIODS)[number]["value"];
export type AdsFilters = { accountId?: string; campaignId?: string; adsetId?: string; period: AdsPeriod; from?: string; to?: string };
type RawParams = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;
const date = (v: string | undefined) => (v && z.iso.date().safeParse(v).success ? v : undefined);

export function parseAdsFilters(params: RawParams): AdsFilters {
  const account = one(params.account);
  const campaign = one(params.campaign);
  const adset = one(params.adset);
  const raw = one(params.period);
  return {
    accountId: account && z.uuid().safeParse(account).success ? account : undefined,
    campaignId: isMetaId(campaign) ? campaign : undefined,
    adsetId: isMetaId(adset) ? adset : undefined,
    period: ADS_PERIODS.find((p) => p.value === raw)?.value ?? "30d",
    from: date(one(params.from)),
    to: date(one(params.to)),
  };
}

/** Hoje no fuso da conta de anúncios: é nele que a Meta fecha o dia. */
export function todayIn(timeZone: string, now = new Date()): string {
  const format = (zone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  try {
    return format(timeZone);
  } catch {
    return format("America/Sao_Paulo");
  }
}

/** A Meta guarda 37 meses. Um mês de folga evita recusar o pedido na virada. */
const MAX_DAYS = 36 * 30;

/** Datas inclusivas para `time_range`, dentro do que a Meta aceita. */
export function dateRange({ period, from, to }: Pick<AdsFilters, "period" | "from" | "to">, today: string): { since: string; until: string } {
  const last = (days: number) => ({ since: shiftDate(today, 1 - days), until: today });
  switch (period) {
    case "today": return last(1);
    case "yesterday": return { since: shiftDate(today, -1), until: shiftDate(today, -1) };
    case "7d": return last(7);
    case "90d": return last(90);
    case "month": return { since: `${today.slice(0, 8)}01`, until: today };
    case "custom": {
      if (!from && !to) return last(30);
      const oldest = shiftDate(today, -MAX_DAYS);
      const clamp = (d: string) => (d > today ? today : d < oldest ? oldest : d);
      const [a, b] = [clamp(from ?? to!), clamp(to ?? today)];
      return a <= b ? { since: a, until: b } : { since: b, until: a };
    }
    default: return last(30);
  }
}
