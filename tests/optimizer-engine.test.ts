import { describe, expect, it } from "vitest";
import type { Metrics } from "@/modules/ads/model";
import { analyze } from "@/modules/analysis/engine";
import { recommend, type AdItem, type AdsetItem, type CampaignItem, type EngineInput, type Week } from "@/modules/optimizer/engine";
import { DEFAULT_SETTINGS, type CampaignRule } from "@/modules/optimizer/model";
import { ruleSchema, settingsSchema } from "@/modules/optimizer/validation";

const week = (spend: number, leads: number, extra: Partial<Metrics> = {}): Metrics => ({ spend, leads, impressions: 8000, reach: 6000, cpm: null, ctr: 2, cpc: null, frequency: 1.3, cpl: null, ...extra });
const ad = (id: string, weeks: Week[], extra: Partial<AdItem> = {}): AdItem => ({ id, name: `Anúncio ${id}`, active: true, effectiveStatus: "ACTIVE", adsetId: "70", campaignId: "80", creative: null, quality: null, weeks, ...extra });
const same = (spend: number, leads: number) => [0, 1, 2, 3].map(() => week(spend, leads));
const add = (list: Week[][]): Week[] => [0, 1, 2, 3].map((i) => list.reduce<Metrics>((t, w) => ({ ...t, spend: t.spend + (w[i]?.spend ?? 0), leads: t.leads + (w[i]?.leads ?? 0), impressions: t.impressions + (w[i]?.impressions ?? 0) }), week(0, 0, { impressions: 0 })));

function run(ads: AdItem[], extra: Partial<EngineInput> = {}) {
  const adset: AdsetItem = { id: "70", name: "Conjunto", active: true, campaignId: "80", dailyBudget: null, learning: false, weeks: add(ads.map((a) => a.weeks)) };
  const campaign: CampaignItem = { id: "80", name: "Campanha", active: true, dailyBudget: 5000, weeks: adset.weeks };
  return recommend({ currency: "BRL", campaigns: [campaign], adsets: [adset], ads, analysis: [], settings: DEFAULT_SETTINGS, rules: [], partial: false, ...extra });
}
const pauses = (r: ReturnType<typeof run>) => r.proposals.filter((p) => p.kind === "pause_ad").map((p) => p.object_id);
const good = ad("1", same(200, 20));

describe("pausar anúncio", () => {
  it("propõe quando é caro no período e em cada uma das duas últimas semanas", () => {
    const r = run([good, ad("2", same(110, 2))]);
    expect(pauses(r)).toEqual(["2"]);
    expect(r.proposals.find((p) => p.kind === "pause_ad")).toMatchObject({ before: { status: "ACTIVE" }, after: { status: "PAUSED" }, details: { confidence: "medium" } });
  });
  it("não propõe se melhorou nas últimas semanas", () => {
    expect(pauses(run([good, ad("2", [week(200, 1), week(200, 1), week(100, 10), week(100, 10)])]))).toEqual([]);
  });
  it("pouco volume: não conclui e avisa", () => {
    for (const weeks of [same(8, 0), [null, null, null, week(400, 1)], [0, 1, 2, 3].map(() => week(110, 2, { impressions: 300 }))]) {
      const r = run([good, ad("2", weeks)]);
      expect(pauses(r)).toEqual([]);
      expect(r.notes.join()).toContain("falta de dados");
    }
    expect(pauses(run([ad("1", same(20, 2)), ad("2", same(60, 0))]))).toEqual([]);
  });
  it("lead mais caro, mas melhor no CRM: não pausa", () => {
    const quality = { leads: 8, qualified: 8, pending: 0 };
    expect(pauses(run([{ ...good, quality: { leads: 80, qualified: 8, pending: 0 } }, ad("2", same(110, 2), { quality })]))).toEqual([]);
    // Ainda sem avaliação também não conta contra ele.
    expect(pauses(run([{ ...good, quality: { leads: 80, qualified: 8, pending: 0 } }, ad("2", same(110, 2), { quality: { leads: 8, qualified: 0, pending: 8 } })]))).toEqual([]);
    const bad = run([{ ...good, quality: { leads: 80, qualified: 60, pending: 0 } }, ad("2", same(150, 2), { quality: { leads: 8, qualified: 1, pending: 0 } })]);
    expect(pauses(bad)).toEqual(["2"]);
    expect(bad.proposals.find((p) => p.kind === "pause_ad")!.details.confidence).toBe("high");
  });
  it("anúncio único, campanha protegida ou lista incompleta: não propõe pausar", () => {
    expect(pauses(run([ad("2", same(110, 2))]))).toEqual([]);
    expect(pauses(run([good, ad("2", same(110, 2))], { rules: [{ campaign_id: "80", blocked: true, autonomy: false, min_daily: null, max_daily: null }] }))).toEqual([]);
    expect(pauses(run([good, ad("2", same(110, 2))], { partial: true }))).toEqual([]);
  });
});

describe("criativo e testes", () => {
  it("desgaste: frequência sobe e cliques caem", () => {
    const worn = ad("1", [week(200, 20, { ctr: 2, frequency: 1.4 }), week(200, 20, { ctr: 1.8, frequency: 1.9 }), week(200, 18, { ctr: 1.4, frequency: 2.4 }), week(200, 15, { ctr: 1.1, frequency: 3.2 })]);
    const r = run([worn, ad("2", same(200, 20))]);
    expect(r.proposals.map((p) => p.kind)).toEqual(["new_creative"]);
    expect(r.proposals[0]).toMatchObject({ before: null, after: null });
    expect(run([good, ad("2", same(200, 20))]).proposals).toEqual([]);
  });
  it("sugere teste A/B quando há um só anúncio", () => {
    expect(run([good]).proposals.map((p) => p.kind)).toEqual(["ab_test"]);
  });
});

describe("orçamento", () => {
  const lead = (id: string, leads: number, qualified: number) => ({ utm_id: id, utm_campaign: null, leads, qualified, pending: 0, discarded: leads - qualified, scheduled: qualified, scheduled_unqualified: 0, done: 3, no_show: 0, won: 1, won_value_cents: 0, recent: 0 });
  function budgets(rules: CampaignRule[] = [], extra: Partial<EngineInput> = {}, weekly = 340) {
    const list = [["80", 1360, 90, 70], ["81", 1600, 40, 6]] as const;
    const analysis = analyze({
      currency: "BRL", metaPartial: false, campaigns: list.map(([id, spend, leads]) => ({ id, name: `C${id}`, status: "ACTIVE", spend, metaLeads: leads })),
      funnel: { leads: list.map(([id, , l, q]) => lead(id, l, q)), reasons: [], returning: [], visits: [] },
    }).campaigns;
    const campaigns: CampaignItem[] = [{ id: "80", name: "C80", active: true, dailyBudget: 5000, weeks: same(weekly, 22) }, { id: "81", name: "C81", active: true, dailyBudget: 6000, weeks: same(400, 10) }];
    const r = recommend({ currency: "BRL", campaigns, adsets: [], ads: [], analysis, settings: DEFAULT_SETTINGS, rules, partial: false, ...extra });
    return { r, moves: r.proposals.filter((p) => p.kind.endsWith("_budget")).map((p) => [p.kind, p.object_id, p.before, p.after]) };
  }
  const max = (value: number): CampaignRule => ({ campaign_id: "80", blocked: false, autonomy: false, min_daily: null, max_daily: value });

  it("sem teto definido, só reduz a pior e explica por que não aumenta a melhor", () => {
    const { r, moves } = budgets();
    expect(moves).toEqual([["decrease_budget", "81", { daily_budget: 6000 }, { daily_budget: 4800 }]]);
    expect(r.notes.join()).toContain("defina o orçamento máximo");
  });
  it("redistribui: o aumento não passa do teto, do percentual nem do que foi liberado", () => {
    expect(budgets([max(100_000)]).moves).toContainEqual(["increase_budget", "80", { daily_budget: 5000 }, { daily_budget: 6000 }]);
    expect(budgets([max(5500)]).moves).toContainEqual(["increase_budget", "80", { daily_budget: 5000 }, { daily_budget: 5500 }]);
    const { r } = budgets([max(100_000), { campaign_id: "81", blocked: false, autonomy: false, min_daily: 5700, max_daily: null }]);
    const by = Object.fromEntries(r.proposals.filter((p) => p.after && "daily_budget" in p.after).map((p) => [p.kind, p]));
    expect([by.decrease_budget.after, by.increase_budget.after]).toEqual([{ daily_budget: 5700 }, { daily_budget: 5300 }]);
    expect(by.increase_budget.details.group).toContain("Redistribuição");
  });
  it("não aumenta quem não gasta o que tem, nem mexe em conjunto em aprendizado", () => {
    expect(budgets([max(100_000)], {}, 100).moves.map((m) => m[0])).toEqual(["decrease_budget"]);
    const learning = ["80", "81"].map((id): AdsetItem => ({ id: `7${id}`, name: "x", active: true, campaignId: id, dailyBudget: null, learning: true, weeks: same(100, 5) }));
    expect(budgets([max(100_000)], { adsets: learning }).moves).toEqual([]);
  });
  it("baixa qualidade vira recomendação, sem execução", () => {
    expect(budgets().r.proposals.find((p) => p.kind === "lead_quality")).toMatchObject({ object_id: "81", before: null, after: null });
  });
  it("nenhuma combinação de regras passa do limite por mudança", () => {
    for (const pct of [1, 7, 13, 20, 30]) for (const cap of [5001, 5100, 7000]) {
      for (const [, , before, after] of budgets([max(cap)], { settings: { ...DEFAULT_SETTINGS, max_change_pct: pct } }).moves) {
        const [b, a] = [before, after].map((c) => (c as { daily_budget: number }).daily_budget);
        expect(Math.abs(a - b) * 100).toBeLessThanOrEqual(b * pct);
      }
    }
  });
});

describe("validação das regras", () => {
  it("lê valores em reais e recusa os inválidos", () => {
    const base = { campaign_id: "80", blocked: false, autonomy: false };
    expect(ruleSchema("BRL").parse({ ...base, min_daily: "20", max_daily: "1.500,50" })).toMatchObject({ min_daily: 2000, max_daily: 150050 });
    expect(ruleSchema("BRL").parse({ ...base, min_daily: "", max_daily: "" })).toMatchObject({ min_daily: null, max_daily: null });
    for (const max_daily of ["-5", "abc", "0", "10"]) expect(ruleSchema("BRL").safeParse({ ...base, min_daily: "20", max_daily }).success, max_daily).toBe(false);
    expect(settingsSchema("BRL").safeParse({ ...DEFAULT_SETTINGS, max_account_daily: "", max_change_pct: "31" }).success).toBe(false);
    expect(settingsSchema("BRL").safeParse({ ...DEFAULT_SETTINGS, max_account_daily: "", autonomy_actions: ["increase_budget"] }).success).toBe(false);
  });
});
