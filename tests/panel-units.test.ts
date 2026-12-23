import { describe, expect, it } from "vitest";
import type { Funnel } from "@/modules/analysis/match";
import { campaignResults, costPer, lowCoverage, toSeries, totalsByCurrency, type Campaign } from "@/modules/panel/metrics";

const campaign = (id: string, name: string, spend: number, currency = "BRL", metaLeads = 0): Campaign => ({ id, name, status: "ACTIVE", currency, spend, metaLeads });
const funnel = (groups: [string | null, string | null, number, number][]) =>
  ({ leads: groups.map(([utm_id, utm_campaign, leads, qualified]) => ({ utm_id, utm_campaign, leads, qualified })), reasons: [], returning: [], visits: [] }) as unknown as Funnel;

describe("campanhas e custos", () => {
  it("o exemplo do dono: CPL de R$ 15 e R$ 75 por qualificado", () => {
    const [total] = totalsByCurrency(campaignResults([campaign("1", "A", 900)], funnel([["1", "A", 60, 12]])));
    expect(costPer(total.spend, total.leads)).toBe(15);
    expect(costPer(total.spend, total.qualified)).toBe(75);
  });
  it("não liga nome repetido, campanha de fora nem lead sem campanha", () => {
    const results = campaignResults([campaign("1", "Igual", 10), campaign("2", "igual", 20), campaign("3", "Única", 5)], funnel([[null, "Igual", 9, 9], ["99", "Única", 9, 9], [null, null, 9, 9], [null, "unica", 4, 1]]));
    expect(results.map((r) => [r.id, r.leads])).toEqual([["2", 0], ["1", 0], ["3", 4]]);
  });
  it("não soma moedas diferentes e põe o real na frente", () => {
    const totals = totalsByCurrency([campaign("1", "A", 100, "USD"), campaign("2", "B", 50)].map((c) => ({ ...c, leads: 1, qualified: 0 })));
    expect(totals.map((t) => [t.currency, t.spend])).toEqual([["BRL", 50], ["USD", 100]]);
  });
  it("sem resultado ou sem gasto não há custo", () => {
    expect(costPer(100, 0)).toBeNull();
    expect(costPer(0, 10)).toBeNull();
  });
  it("avisa só quando faltam leads da Meta no CRM", () => {
    const total = { currency: "BRL", spend: 1, qualified: 0 };
    expect(lowCoverage({ ...total, leads: 6, metaLeads: 10 })).toBe(0.6);
    expect(lowCoverage({ ...total, leads: 7, metaLeads: 10 })).toBeNull();
    expect(lowCoverage({ ...total, leads: 0, metaLeads: 0 })).toBeNull();
  });
});

describe("série do gráfico", () => {
  it("inclui os dias sem lead e soma clientes no mesmo dia", () => {
    const { unit, buckets } = toSeries([{ d: "2026-03-01", leads: 2, qualified: 1 }, { d: "2026-03-01", leads: 3, qualified: 0 }], "2026-02-27", "2026-03-02");
    expect(unit).toBe("dia");
    expect(buckets.map((b) => [b.from, b.leads, b.qualified])).toEqual([["2026-02-27", 0, 0], ["2026-02-28", 0, 0], ["2026-03-01", 5, 1], ["2026-03-02", 0, 0]]);
  });
  it.each([["semana", "2026-01-01", "2026-06-30"], ["mês", "2024-11-15", "2026-06-30"]])("período longo vira %s, sem buraco nem sobra", (unit, since, until) => {
    const series = toSeries([{ d: until, leads: 7, qualified: 2 }], since, until);
    expect(series.unit).toBe(unit);
    expect(series.buckets[0].from).toBe(since);
    expect(series.buckets.at(-1)).toMatchObject({ to: until, leads: 7, qualified: 2 });
    series.buckets.slice(1).forEach((b, i) => expect(Date.parse(b.from) - Date.parse(series.buckets[i].to)).toBe(86_400_000));
  });
});
