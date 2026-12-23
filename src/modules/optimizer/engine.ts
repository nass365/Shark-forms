import { currencyUnit, moneyFormatter, type Creative, type Metrics } from "@/modules/ads/model";
import type { CampaignAnalysis } from "@/modules/analysis/engine";
import { compareRates, compareYield } from "@/modules/analysis/stats";
import type { CampaignRule, Change, Details, Kind, Proposal, Settings } from "./model";

/**
 * Motor de recomendações. Função pura: não acessa a Meta nem o banco.
 * Só propõe. Quem decide se uma proposta pode sair daqui é o banco.
 */
export type Week = Metrics | null;
type Item = { id: string; name: string; active: boolean; /** Quatro semanas fechadas, da mais antiga à mais nova. */ weeks: Week[] };
export type AdItem = Item & { adsetId: string; campaignId: string; effectiveStatus: string; creative: Creative | null; quality: Quality | null };
export type AdsetItem = Item & { campaignId: string; dailyBudget: number | null; learning: boolean };
export type CampaignItem = Item & { dailyBudget: number | null };
/** Leads do CRM ligados ao anúncio. null: nenhum lead veio com o nome dele. */
export type Quality = { leads: number; qualified: number; pending: number };

export type EngineInput = {
  currency: string; campaigns: CampaignItem[]; adsets: AdsetItem[]; ads: AdItem[]; analysis: CampaignAnalysis[];
  settings: Settings; rules: CampaignRule[];
  /** A lista da Meta veio cortada: recomenda, mas não propõe execução. */
  partial: boolean;
};
export type EngineResult = { proposals: Proposal[]; notes: string[] };

/** 99%: muitos anúncios são comparados de uma vez, e com 95% alguns pareceriam ruins por acaso. */
const STRONG = 2.576;
/** Quanto mais caro que os vizinhos, em cada uma das duas últimas semanas, para ser "consistente". */
const CONSISTENT = 1.3;
const EXPECTED_LEADS = 5;

type Totals = { spend: number; leads: number; impressions: number };
const total = (weeks: Week[]): Totals =>
  weeks.reduce<Totals>((t, w) => (w ? { spend: t.spend + w.spend, leads: t.leads + w.leads, impressions: t.impressions + w.impressions } : t), { spend: 0, leads: 0, impressions: 0 });
const mergeWeeks = (items: Item[]) => [0, 1, 2, 3].map((i) => total(items.map((x) => x.weeks[i] ?? null)));
const sumTotals = (list: Totals[]) => list.reduce((t, w) => ({ spend: t.spend + w.spend, leads: t.leads + w.leads, impressions: t.impressions + w.impressions }), { spend: 0, leads: 0, impressions: 0 });
const addQuality = (list: (Quality | null)[]): Quality | null => {
  const known = list.filter((q): q is Quality => q !== null);
  return known.length ? known.reduce((t, q) => ({ leads: t.leads + q.leads, qualified: t.qualified + q.qualified, pending: t.pending + q.pending }), { leads: 0, qualified: 0, pending: 0 }) : null;
};

export function recommend(input: EngineInput): EngineResult {
  const { currency, campaigns, adsets, ads, analysis, settings, rules, partial } = input;
  const money = moneyFormatter(currency);
  const unit = currencyUnit(currency);
  const ruleOf = new Map(rules.map((r) => [r.campaign_id, r]));
  const proposals: Proposal[] = [];
  const notes: string[] = [];
  let thin = 0;

  const push = (campaign: CampaignItem, kind: Kind, level: Proposal["level"], item: { id: string; name: string }, details: Details, change?: [Change, Change]) =>
    proposals.push({
      kind, level, object_id: item.id, object_name: item.name, campaign_id: campaign.id, campaign_name: campaign.name, currency,
      before: change?.[0] ?? null, after: change?.[1] ?? null, details,
    });

  /* ------------------------------------------- anúncios e conjuntos ruins */
  const weak = (item: Item & { quality: Quality | null }, siblings: (Item & { quality: Quality | null })[]): Details | "thin" | null => {
    const rest = siblings.filter((s) => s.id !== item.id && total(s.weeks).spend > 0);
    const mine = total(item.weeks);
    if (mine.spend <= 0 || rest.length === 0) return null;
    const restWeeks = mergeWeeks(rest);
    const other = sumTotals(restWeeks);
    if (item.weeks.filter((w) => w && w.impressions > 0).length * 7 < settings.min_days || mine.impressions < settings.min_impressions || mine.leads + other.leads < settings.min_leads || other.leads === 0) return "thin";
    const otherCpl = other.spend / other.leads;
    const expected = mine.spend / otherCpl;
    if (expected < EXPECTED_LEADS) return "thin";
    const z = compareYield(mine.leads, mine.spend, other.leads, other.spend);
    if (z === null || z > -STRONG) return null;
    const consistent = [2, 3].every((i) => {
      const w = item.weeks[i];
      const r = restWeeks[i];
      return w && w.spend > 0 && r.leads > 0 && w.spend / Math.max(w.leads, 1) >= CONSISTENT * (r.spend / r.leads) * (w.leads === 0 ? 0.5 : 1);
    });
    if (!consistent) return null;

    // Lead mais caro pode ser lead melhor: com a qualidade conhecida, é ela que decide.
    const q = item.quality;
    const restQ = addQuality(rest.map((s) => s.quality));
    const known = q !== null && restQ !== null && q.leads >= 5 && restQ.qualified >= 5 && q.leads >= mine.leads * 0.7 && restQ.leads >= other.leads * 0.7;
    if (known) {
      // Os pendentes entram como se qualificassem: a dúvida favorece o anúncio.
      const zq = compareYield(q.qualified + q.pending, mine.spend, restQ.qualified, other.spend);
      if (zq === null || zq > -1.96) return null;
    }
    return {
      reason: `Traz leads mais caros que os outros do mesmo grupo no período inteiro e em cada uma das duas últimas semanas. A diferença é maior do que o acaso explicaria.`,
      evidence: [
        { label: "Investimento em 28 dias", value: money(mine.spend) },
        { label: "Leads (Meta)", value: String(mine.leads) },
        { label: "Custo por lead", value: mine.leads ? money(mine.spend / mine.leads) : "sem leads" },
        { label: "Custo por lead dos outros", value: money(otherCpl) },
        ...(known
          ? [{ label: "Qualificados no CRM", value: `${q.qualified} de ${q.leads}` }, { label: "Qualificados dos outros", value: `${restQ.qualified} de ${restQ.leads}` }]
          : [{ label: "Qualidade dos leads", value: "não conhecida neste nível (faltam leads no CRM com o nome do anúncio)" }]),
      ],
      impact: `Com o custo dos outros, ${money(mine.spend)} teriam dado cerca de ${Math.round(expected)} leads em vez de ${mine.leads}. É uma conta sobre o período, não uma previsão.`,
      confidence: known && z <= -3.29 && expected >= 10 ? "high" : "medium",
    };
  };

  for (const campaign of campaigns.filter((c) => c.active)) {
    const rule = ruleOf.get(campaign.id);
    const canPropose = !partial && !rule?.blocked;
    const sets = adsets.filter((s) => s.campaignId === campaign.id && s.active);
    const withQuality = sets.map((s) => ({ ...s, quality: addQuality(ads.filter((a) => a.adsetId === s.id).map((a) => a.quality)) }));
    const pausedSets = new Set<string>();
    for (const set of withQuality) {
      const found = weak(set, withQuality);
      if (found === "thin") thin++;
      else if (found && canPropose) {
        pausedSets.add(set.id);
        push(campaign, "pause_adset", "adset", set, found, [{ status: "ACTIVE" }, { status: "PAUSED" }]);
      }
    }
    for (const set of sets) {
      const live = ads.filter((a) => a.adsetId === set.id && a.active);
      for (const ad of live) {
        const found = pausedSets.has(set.id) ? null : weak(ad, live);
        if (found === "thin") thin++;
        else if (found && canPropose) push(campaign, "pause_ad", "ad", ad, found, [{ status: "ACTIVE" }, { status: "PAUSED" }]);
        fatigue(campaign, ad);
      }
    }

    // Um teste por campanha: o conjunto que mais investe e depende de um único anúncio.
    const single = sets
      .map((s) => ({ set: s, live: ads.filter((a) => a.adsetId === s.id && a.active), sum: total(s.weeks) }))
      .filter((x) => x.live.length === 1 && x.sum.leads >= EXPECTED_LEADS)
      .sort((a, b) => b.sum.spend - a.sum.spend)[0];
    if (single) {
      const days = Math.ceil(200 / (single.sum.leads / 28));
      push(campaign, "ab_test", "adset", single.set, {
        reason: `O conjunto depende de um único anúncio, “${single.live[0].name}”. Sem outro para comparar, não dá para saber se ele é bom ou só o único.`,
        items: ["Crie uma variação mudando uma coisa só: a imagem, o título ou a oferta.", "Use o teste A/B da Meta, para o público ser dividido igualmente.", "Defina antes o critério: custo por lead qualificado, não só CPL."],
        evidence: [{ label: "Leads em 28 dias", value: String(single.sum.leads) }],
        impact: `Para confirmar uma diferença de 50% no custo são precisos cerca de 100 leads por versão. No ritmo atual, uns ${days} dias.${days > 60 ? " É tempo demais: só vale com mais verba ou para testar uma mudança grande." : ""}`,
      });
    }
    for (const ad of ads.filter((a) => a.campaignId === campaign.id && (a.effectiveStatus === "DISAPPROVED" || a.effectiveStatus === "WITH_ISSUES"))) {
      push(campaign, "improve", "ad", ad, { reason: ad.effectiveStatus === "DISAPPROVED" ? "A Meta reprovou este anúncio, e ele não está sendo exibido." : "A Meta aponta um problema neste anúncio.", items: ["Veja o motivo no Gerenciador de Anúncios e corrija ou peça nova análise."] });
    }
  }

  /* ------------------------------------------------------ criativo cansado */
  function fatigue(campaign: CampaignItem, ad: AdItem) {
    const last = ad.weeks[3];
    const first = ad.weeks.slice(0, 2).find((w) => w && w.impressions >= settings.min_impressions / 2);
    if (!last || !first || last.impressions < settings.min_impressions / 2 || last.ctr === null || first.ctr === null || first.ctr <= 0) return;
    if ((last.frequency ?? 0) < 2.5 || (last.frequency ?? 0) <= (first.frequency ?? 0) || last.ctr > first.ctr * 0.8) return;
    const clicks = (w: Metrics) => Math.round(((w.ctr ?? 0) / 100) * w.impressions);
    const z = compareRates(clicks(last), last.impressions, clicks(first), first.impressions);
    if (z === null || z > -STRONG) return;
    const best = ads
      .filter((a) => a.id !== ad.id && total(a.weeks).leads >= 10)
      .map((a) => ({ ad: a, cpl: total(a.weeks).spend / total(a.weeks).leads }))
      .sort((a, b) => a.cpl - b.cpl)[0];
    const pct = (v: number) => `${v.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;
    const freq = (v: number | null) => (v ?? 0).toLocaleString("pt-BR", { maximumFractionDigits: 1 });
    push(campaign, "new_creative", "ad", ad, {
      reason: "O público está vendo o anúncio mais vezes e clicando menos: sinais de desgaste do criativo.",
      evidence: [
        { label: "Frequência semanal", value: `de ${freq(first.frequency)} para ${freq(last.frequency)}` },
        { label: "Cliques por impressão", value: `de ${pct(first.ctr)} para ${pct(last.ctr)}` },
      ],
      items: [
        "Produza uma nova versão com outra imagem ou abertura, mantendo a oferta.",
        ...(best ? [`Referência da conta: “${best.ad.name}”${best.ad.creative?.title ? `, com o título “${best.ad.creative.title}”` : ""}, tem ${money(best.cpl)} por lead.`] : []),
        "Suba a nova versão junto e só pause a antiga depois de comparar.",
      ],
      impact: "Não dá para estimar o ganho de um criativo que ainda não existe.",
    });
  }

  /* -------------------------------------------------------------- orçamento */
  type Move = { campaign: CampaignItem; level: "campaign" | "adset"; item: { id: string; name: string }; before: number; a: CampaignAnalysis; rule?: CampaignRule };
  const downs: Move[] = [];
  const ups: Move[] = [];
  for (const a of analysis) {
    const campaign = campaigns.find((c) => c.id === a.id);
    if (!campaign?.active || (a.verdict !== "worse" && a.verdict !== "better") || a.metrics.leads < settings.min_leads || partial) continue;
    const rule = ruleOf.get(a.id);
    if (rule?.blocked) continue;
    const sets = adsets.filter((s) => s.campaignId === a.id && s.active);
    if (sets.some((s) => s.learning)) {
      notes.push(`“${a.name}” está em aprendizado na Meta: o orçamento não deve mudar agora.`);
      continue;
    }
    const funded = sets.filter((s) => s.dailyBudget !== null);
    const holder = campaign.dailyBudget !== null ? { level: "campaign" as const, item: campaign, before: campaign.dailyBudget } : funded.length === 1 && sets.length === 1 ? { level: "adset" as const, item: funded[0], before: funded[0].dailyBudget! } : null;
    if (!holder) {
      push(campaign, "review_budget", "campaign", campaign, {
        reason: a.verdict === "worse" ? "Cada real traz menos leads qualificados que nas outras campanhas." : "Cada real traz mais leads qualificados que nas outras campanhas.",
        evidence: costEvidence(a), items: ["O orçamento está dividido em vários conjuntos ou é total, não diário. Ajuste direto na Meta."],
      });
      continue;
    }
    (a.verdict === "worse" ? downs : ups).push({ campaign, ...holder, a, rule });
  }

  function costEvidence(a: CampaignAnalysis) {
    return ["spend", "leads", "qualified", "cost_qualified", "others_cost_qualified"].flatMap((id) => a.evidence.find((e) => e.id === id) ?? []).map(({ label, value }) => ({ label, value }));
  }
  const pct = settings.max_change_pct / 100;
  /** Arredonda para valor inteiro da moeda sem nunca passar do limite. */
  const lowered = downs.flatMap((m) => {
    const after = Math.max(Math.ceil((m.before * (1 - pct)) / unit) * unit, m.rule?.min_daily ?? 0);
    return after < m.before ? [{ ...m, after }] : [];
  });
  let freed = lowered.reduce((t, m) => t + m.before - m.after, 0);
  const redistribution = freed > 0 && ups.some((m) => m.rule?.max_daily);
  for (const m of lowered) {
    push(m.campaign, "decrease_budget", m.level, m.item, {
      reason: "Cada real traz menos leads qualificados que nas outras campanhas, e a diferença é maior do que o acaso explicaria.",
      evidence: costEvidence(m.a), confidence: m.a.confidence.level === "high" ? "high" : "medium",
      impact: `Libera ${money((m.before - m.after) / unit)} por dia.`,
      ...(redistribution ? { group: "Redistribuição: aprove primeiro esta redução." } : {}),
    }, [{ daily_budget: m.before }, { daily_budget: m.after }]);
  }
  for (const m of ups) {
    const max = m.rule?.max_daily;
    if (!max) {
      notes.push(`“${m.a.name}” vai melhor que as outras. Para receber propostas de aumento, defina o orçamento máximo dela nas regras.`);
      continue;
    }
    const spentLastWeek = (m.level === "campaign" ? m.campaign : adsets.find((s) => s.id === m.item.id)!).weeks[3]?.spend ?? 0;
    if (spentLastWeek / 7 < (m.before / unit) * 0.8) {
      notes.push(`“${m.a.name}” vai bem, mas não gasta o orçamento que já tem: aumentar não ajudaria.`);
      continue;
    }
    // Havendo redução, o aumento não passa do que ela libera: o total não cresce.
    const room = redistribution ? freed : Infinity;
    const after = Math.min(Math.floor((m.before * (1 + pct)) / unit) * unit, max, m.before + Math.floor(room / unit) * unit);
    if (after <= m.before) continue;
    if (redistribution) freed -= after - m.before;
    push(m.campaign, "increase_budget", m.level, m.item, {
      reason: "Cada real traz mais leads qualificados que nas outras campanhas, e a campanha gasta quase todo o orçamento.",
      evidence: costEvidence(m.a), confidence: m.a.confidence.level === "high" ? "high" : "medium",
      impact: `Acrescenta até ${money((after - m.before) / unit)} por dia. O custo por lead pode subir com mais verba: acompanhe.`,
      ...(redistribution ? { group: "Redistribuição: usa só o que a redução das outras libera." } : {}),
    }, [{ daily_budget: m.before }, { daily_budget: after }]);
  }

  /* -------------------------------------------------- qualidade e melhorias */
  for (const a of analysis) {
    const campaign = campaigns.find((c) => c.id === a.id);
    if (!campaign?.active) continue;
    const quality = new Set(["quality", "cpl_misleading"]);
    // Já viraram propostas próprias acima.
    const covered = new Set(["costly_qualified"]);
    for (const [kind, list] of [
      ["lead_quality", a.problems.filter((p) => quality.has(p.id))],
      ["improve", a.problems.filter((p) => !quality.has(p.id) && !covered.has(p.id))],
    ] as const) {
      if (list.length === 0) continue;
      const recs = a.recommendations.filter((r) => list.some((p) => p.id === r.problem));
      push(campaign, kind, "campaign", campaign, {
        reason: list.map((p) => p.text).join(" "),
        items: recs.map((r) => r.action),
        ...(recs[0] ? { impact: recs[0].impact } : {}),
      });
    }
  }

  if (partial) notes.push("A conta tem mais itens do que uma consulta traz. Por segurança, só há recomendações, sem propostas de execução.");
  if (thin) notes.push(`${thin} ${thin === 1 ? "anúncio ou conjunto ficou" : "anúncios ou conjuntos ficaram"} sem conclusão por falta de dados suficientes.`);
  return { proposals, notes };
}
