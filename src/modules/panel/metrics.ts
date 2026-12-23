import type { Funnel } from "@/modules/analysis/match";
import { createMatcher } from "@/modules/analysis/match";
import { shiftDate } from "@/lib/responses/filters";

/** Contas do painel. Funções puras, sem rede. */

export type PanelForm = { id: string; title: string; slug: string; published: boolean; views: number; completes: number };
/** Retorno de client_panel() e de cada item de agency_panel(). */
export type ClientNumbers = {
  id: string; leads: number; qualified: number; won: number; won_value_cents: number; meetings: number;
  days: { d: string; leads: number; qualified: number }[]; forms: PanelForm[]; funnel: Funnel | null;
};
export type Clinics = { found: number; qualified: number; contacted: number; replied: number; meetings: number; won: number };
export type AgencyNumbers = {
  clients: ClientNumbers[]; commercial_meetings: number; clinics: Clinics; activity: { contacts: number; replies: number; meetings: number };
};

export type Campaign = { id: string; name: string; status: string; currency: string; spend: number; metaLeads: number };
export type CampaignResult = Campaign & { leads: number; qualified: number };

/** Junta cada campanha da Meta aos leads do CRM, com a mesma regra da Análise. */
export function campaignResults(campaigns: Campaign[], funnel: Funnel | null): CampaignResult[] {
  const match = createMatcher(campaigns);
  const results = new Map(campaigns.map((c) => [c.id, { ...c, leads: 0, qualified: 0 }]));
  for (const group of funnel?.leads ?? []) {
    const found = match(group);
    if (!found) continue;
    const c = results.get(found.id)!;
    c.leads += group.leads;
    c.qualified += group.qualified;
  }
  return [...results.values()].sort((a, b) => b.spend - a.spend || a.name.localeCompare(b.name, "pt-BR"));
}

export type AdTotals = { currency: string; spend: number; leads: number; qualified: number; metaLeads: number };
/** Moedas diferentes nunca são somadas. O real vem primeiro. */
export function totalsByCurrency(results: CampaignResult[]): AdTotals[] {
  const totals = new Map<string, AdTotals>();
  for (const r of results) {
    const t = totals.get(r.currency) ?? { currency: r.currency, spend: 0, leads: 0, qualified: 0, metaLeads: 0 };
    t.spend += r.spend; t.leads += r.leads; t.qualified += r.qualified; t.metaLeads += r.metaLeads;
    totals.set(r.currency, t);
  }
  return [...totals.values()].sort((a, b) => Number(b.currency === "BRL") - Number(a.currency === "BRL") || a.currency.localeCompare(b.currency));
}

/** Sem resultado o custo não existe: não é zero. */
export const costPer = (spend: number, results: number) => (results > 0 && spend > 0 ? spend / results : null);

const LOW_COVERAGE = 0.7;
/** Parte dos leads que a Meta informa e que chegou ao CRM com campanha. Só avisa quando falta muita coisa. */
export function lowCoverage(t: AdTotals): number | null {
  const share = t.metaLeads > 0 ? t.leads / t.metaLeads : 1;
  return share < LOW_COVERAGE ? share : null;
}

export type Bucket = { from: string; to: string; leads: number; qualified: number };
export type Series = { unit: "dia" | "semana" | "mês"; buckets: Bucket[] };
const DAY = 86_400_000;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

/** Todos os dias do período, inclusive os sem lead. Períodos longos viram semanas ou meses. */
export function toSeries(days: { d: string; leads: number; qualified: number }[], since: string, until: string): Series {
  const span = daysBetween(since, until) + 1;
  const unit = span <= 92 ? "dia" : span <= 400 ? "semana" : "mês";
  const buckets: Bucket[] = [];
  for (let from = since; from <= until; ) {
    const end = unit === "dia" ? from : unit === "semana" ? shiftDate(from, 6) : shiftDate(nextMonth(from), -1);
    const to = end > until ? until : end;
    buckets.push({ from, to, leads: 0, qualified: 0 });
    from = shiftDate(to, 1);
  }
  for (const day of days) {
    const bucket = buckets.find((b) => day.d >= b.from && day.d <= b.to);
    if (bucket) { bucket.leads += day.leads; bucket.qualified += day.qualified; }
  }
  return { unit, buckets };
}
function nextMonth(date: string) {
  const [y, m] = date.split("-").map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
}
