/** Liga a campanha anotada na origem do lead (UTM) à campanha da Meta. Sem palpite: ID ou nome igual. */

export type Origin = { utm_id: string | null; utm_campaign: string | null };
export type LeadGroup = Origin & {
  leads: number; qualified: number; pending: number; discarded: number; scheduled: number; scheduled_unqualified: number;
  done: number; no_show: number; won: number; won_value_cents: number; recent: number;
};
export type VisitGroup = Origin & { views: number; starts: number; completes: number };
/** Retorno de campaign_funnel(). */
export type Funnel = {
  leads: LeadGroup[];
  reasons: (Origin & { reason: string; total: number })[];
  returning: (Origin & { total: number })[];
  visits: VisitGroup[];
};

const normalize = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

export type MatchKind = "id" | "name";
export function createMatcher(campaigns: { id: string; name: string }[]) {
  const ids = new Set(campaigns.map((c) => c.id));
  const names = new Map<string, string | null>();
  // Nome repetido em duas campanhas: não dá para saber qual é, então não liga a nenhuma.
  for (const c of campaigns) names.set(normalize(c.name), names.has(normalize(c.name)) ? null : c.id);
  return ({ utm_id, utm_campaign }: Origin): { id: string; by: MatchKind } | null => {
    const byId = [utm_id, utm_campaign].map((v) => v?.trim()).find((v) => v && ids.has(v));
    if (byId) return { id: byId, by: "id" };
    // Trouxe um ID que não é desta conta: o nome igual seria coincidência.
    if (utm_id && /^\d+$/.test(utm_id.trim())) return null;
    const byName = utm_campaign ? names.get(normalize(utm_campaign)) : null;
    return byName ? { id: byName, by: "name" } : null;
  };
}
