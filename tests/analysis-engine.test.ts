import { describe, expect, it } from "vitest";
import { analyze, type AnalysisInput, type CampaignAnalysis } from "@/modules/analysis/engine";
import { createMatcher, type LeadGroup, type VisitGroup } from "@/modules/analysis/match";
import { compareRates, compareYield, likelyRange } from "@/modules/analysis/stats";

type Case = { id: string; spend: number; metaLeads?: number; views?: [number, number, number]; returning?: number; reason?: string } & Partial<Omit<LeadGroup, "utm_id" | "utm_campaign">>;
function run(cases: Case[], extra: Partial<AnalysisInput> = {}) {
  const leads: LeadGroup[] = [];
  const visits: VisitGroup[] = [];
  for (const g of cases) {
    const { id, views } = g;
    const total = g.leads ?? 0;
    const qualified = g.qualified ?? 0;
    const pending = g.pending ?? 0;
    if (total) leads.push({ scheduled: g.scheduled ?? 0, scheduled_unqualified: g.scheduled_unqualified ?? 0, done: g.done ?? 0, no_show: g.no_show ?? 0, won: g.won ?? 0, won_value_cents: 0, recent: g.recent ?? 0, discarded: total - qualified - pending, leads: total, qualified, pending, utm_id: id, utm_campaign: `Campanha ${id}` });
    if (views) visits.push({ utm_id: id, utm_campaign: null, views: views[0], starts: views[1], completes: views[2] });
  }
  return analyze({
    currency: "BRL", metaPartial: false,
    campaigns: cases.map((c) => ({ id: c.id, name: `Campanha ${c.id}`, status: "ACTIVE", spend: c.spend, metaLeads: c.metaLeads ?? c.leads ?? 0 })),
    funnel: {
      leads, visits,
      reasons: cases.flatMap((c) => (c.reason ? [{ utm_id: c.id, utm_campaign: null, reason: c.reason, total: 3 }] : [])),
      returning: cases.flatMap((c) => (c.returning ? [{ utm_id: c.id, utm_campaign: null, total: c.returning }] : [])),
    },
    ...extra,
  });
}
const of = (r: ReturnType<typeof run>, id: string) => r.campaigns.find((c) => c.id === id)!;
const problems = (c: CampaignAnalysis) => c.problems.map((p) => p.id);
const clean = (text: string) => text.replace(/\u00a0/g, " ");

describe("exemplo do pedido: R$ 900, 60 leads, 12 qualificados", () => {
  it("mostra que o CPL de R$ 15 vira R$ 75 por qualificado", () => {
    const c = of(run([{ id: "1", spend: 900, leads: 60, qualified: 12 }]), "1");
    expect(c.metrics).toMatchObject({ cpl: 15, costPerQualified: 75, qualificationRate: 0.2 });
    expect(clean(c.diagnosis[0])).toBe("R$ 900,00 trouxeram 60 leads, a R$ 15,00 cada. Destes, 12 foram qualificados (20%): cada qualificado custou R$ 75,00, 5 vezes o CPL.");
    expect(problems(c)).toContain("quality");
    // Sozinha, não há com o que comparar: diz isso em vez de estimar.
    expect(c.confidence.reasons.join()).toContain("Não há outra campanha");
    expect(c.recommendations.find((r) => r.problem === "quality")!.impact).toContain("Não dá para estimar");
  });

  it("ao lado de uma campanha de CPL maior e melhor qualidade, aponta que o CPL engana", () => {
    const r = run([{ id: "1", spend: 900, leads: 60, qualified: 12, reason: "Mora longe" }, { id: "2", spend: 1500, leads: 50, qualified: 40 }]);
    const cheap = of(r, "1");
    const good = of(r, "2");
    expect(cheap.metrics.cpl!).toBeLessThan(good.metrics.cpl!);
    expect(problems(cheap)).toEqual(expect.arrayContaining(["cpl_misleading", "quality"]));
    expect(["attention", "worse"]).toContain(cheap.verdict);
    // 60 × 80% = 48 qualificados; 900 / 48 = 18,75.
    expect(clean(cheap.recommendations.find((x) => x.problem === "quality")!.impact)).toContain("48 qualificados em vez de 12, a R$ 18,75 cada");
    expect(cheap.recommendations.find((x) => x.problem === "quality")!.action).toContain("Mora longe");
    expect(good.diagnosis.join()).toContain("O CPL sozinho não justifica cortá-la");
  });
});

describe("não trata falta de dado como resultado", () => {
  it("leads ainda sem avaliação não viram baixa qualidade", () => {
    const c = of(run([{ id: "1", spend: 900, leads: 60, qualified: 5, pending: 50 }, { id: "2", spend: 900, leads: 60, qualified: 30 }]), "1");
    expect(problems(c)).toContain("pending");
    expect(problems(c)).not.toContain("quality");
    expect(problems(c)).not.toContain("costly_qualified");
    expect(c).toMatchObject({ verdict: "inconclusive", confidence: { level: "low" } });
  });
  it("nem favorece quem é comparado com campanhas ainda pendentes", () => {
    const c = of(run([{ id: "1", spend: 900, leads: 60, qualified: 30 }, { id: "2", spend: 900, leads: 60, qualified: 5, pending: 50 }]), "1");
    expect(c.verdict).not.toBe("better");
  });
  it("leads que não chegaram ao CRM: avisa, fica inconclusivo e não compara", () => {
    const r = run([{ id: "1", spend: 900, metaLeads: 60, leads: 6, qualified: 1, returning: 4 }, { id: "2", spend: 900, leads: 60, qualified: 30 }]);
    expect(problems(of(r, "1"))).toEqual(["attribution"]);
    expect(of(r, "1").verdict).toBe("inconclusive");
    expect(of(r, "1").evidence.find((e) => e.id === "returning")?.value).toBe("4");
    // E não serve de régua para a outra.
    expect(of(r, "2").evidence.some((e) => e.id === "others_cpl")).toBe(false);
  });
  it("poucos leads: inconclusivo, sem taxa apresentada como tendência", () => {
    const c = of(run([{ id: "1", spend: 50, leads: 3, qualified: 0 }, { id: "2", spend: 900, leads: 60, qualified: 30 }]), "1");
    expect(c.verdict).toBe("inconclusive");
    expect(problems(c)).toEqual([]);
    expect(c.metrics.costPerQualified).toBeNull();
  });
  it("sem visitas registradas, a conversão do formulário é desconhecida, não zero", () => {
    const c = of(run([{ id: "1", spend: 900, leads: 60, qualified: 30 }]), "1");
    expect(c.metrics.formRate).toBeNull();
    expect(c.evidence.find((e) => e.id === "views")?.value).toBe("sem registro");
  });
  it("leads de campanha desconhecida e sem campanha são contados à parte", () => {
    const base = { leads: 4, qualified: 1, pending: 1, discarded: 2, scheduled: 0, scheduled_unqualified: 0, done: 0, no_show: 0, won: 0, won_value_cents: 0, recent: 0 };
    const r = run([{ id: "1", spend: 10 }], { funnel: { leads: [{ ...base, utm_id: null, utm_campaign: "outra" }, { ...base, utm_id: null, utm_campaign: null }], reasons: [], returning: [], visits: [] } });
    expect(r).toMatchObject({ unmatched: [{ label: "outra", leads: 4 }], withoutCampaign: 4, totals: { leads: 0 } });
  });
});

describe("outros problemas", () => {
  const good: Case = { id: "2", spend: 1000, leads: 50, qualified: 30, scheduled: 25, done: 20, won: 8, views: [200, 150, 60] };
  it("formulário, agendamento, faltas, conversão e etapa desatualizada", () => {
    const c = of(run([{ id: "1", spend: 1000, leads: 50, qualified: 30, scheduled: 10, scheduled_unqualified: 2, done: 6, no_show: 4, views: [400, 200, 50] }, good]), "1");
    expect(problems(c)).toEqual(["form", "scheduling", "no_show", "no_conversion", "crm_inconsistent"]);
    expect(c.recommendations.find((r) => r.problem === "form")!.impact).toContain("cerca de 120 envios em vez de 50");
  });
  it("gasto sem lead só é problema quando já deveria ter havido algum", () => {
    expect(problems(of(run([{ id: "1", spend: 200 }, good]), "1"))).toEqual(["no_leads"]);
    expect(problems(of(run([{ id: "1", spend: 30 }, good]), "1"))).toEqual([]);
  });
  it("campanha claramente melhor", () => {
    const c = of(run([{ id: "1", spend: 500, leads: 60, qualified: 50, scheduled: 40, done: 30, won: 12 }, { ...good, spend: 2000 }]), "1");
    expect(c).toMatchObject({ verdict: "better", problems: [], confidence: { level: "high" } });
  });
});

describe("rastreabilidade", () => {
  it("todo problema aponta evidência existente; toda causa é hipótese com verificação; sem NaN ou infinito", () => {
    const values = [0, 3, 12, 40];
    for (const spend of [0, 100, 900]) for (const leads of values) for (const q of values) for (const pending of values) {
      if (q + pending > leads) continue;
      const r = run([
        { id: "1", spend, leads, qualified: q, pending, metaLeads: 40, scheduled: q, done: Math.floor(q / 2), no_show: Math.floor(q / 4), views: [100, 50, leads] },
        { id: "2", spend: 700, leads: 50, qualified: 25, views: [100, 80, 50] },
      ]);
      for (const c of r.campaigns) {
        const ids = new Set(c.evidence.map((e) => e.id));
        for (const p of c.problems) expect(p.evidence.filter((e) => !ids.has(e)), p.id).toEqual([]);
        for (const x of c.causes) expect(problems(c).includes(x.problem) && x.check.length > 10).toBe(true);
        for (const x of c.recommendations) expect(x.impact.length).toBeGreaterThan(10);
        expect(c.confidence.reasons.length).toBeGreaterThan(0);
      }
      expect(JSON.stringify(r)).not.toMatch(/NaN|Infinity|∞|undefined/);
    }
  });
});

describe("ligação e estatística", () => {
  it("liga por ID, depois por nome igual, e nunca por semelhança", () => {
    const match = createMatcher([{ id: "11", name: "Implante Dezembro" }, { id: "22", name: "Repetida" }, { id: "33", name: "repetida " }]);
    const o = (utm_id: string | null, utm_campaign: string | null) => match({ utm_id, utm_campaign });
    expect(o("11", "nome antigo")).toEqual({ id: "11", by: "id" });
    expect(o(null, "11")).toEqual({ id: "11", by: "id" });
    expect(o(null, "  implante   DEZEMBRO")).toEqual({ id: "11", by: "name" });
    expect(o(null, "implante-dez")).toBeNull();
    expect(o(null, "Repetida")).toBeNull();
    expect(o("99", "Implante Dezembro")).toBeNull();
    expect(o(null, null)).toBeNull();
  });
  it("só acusa diferença quando ela é maior que o acaso", () => {
    expect(compareRates(12, 60, 40, 50)!).toBeLessThan(-1.96);
    expect(Math.abs(compareRates(12, 60, 11, 50)!)).toBeLessThan(1.96);
    expect(compareRates(1, 5, 40, 50)).toBeNull();
    expect(compareYield(5, 1000, 50, 1000)!).toBeLessThan(-1.96);
    expect(compareYield(1, 10, 2, 10)).toBeNull();
    const [low, high] = likelyRange(12, 60);
    expect([low.toFixed(3), high.toFixed(3)]).toEqual(["0.118", "0.318"]);
  });
});
