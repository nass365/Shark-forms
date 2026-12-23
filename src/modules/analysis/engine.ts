import { moneyFormatter } from "@/modules/ads/model";
import { createMatcher, type Funnel, type MatchKind } from "./match";
import { compareRates, compareYield, likelyRange, SIGNIFICANT } from "./stats";

/**
 * Motor de análise. Função pura: os mesmos números dão sempre a mesma análise.
 * Regras que não podem ser quebradas aqui:
 *  - problema é fato medido e aponta para as evidências;
 *  - causa é sempre hipótese e diz como verificar;
 *  - impacto é conta sobre os números do período, nunca promessa;
 *  - sem dado suficiente, diz que não sabe.
 */

export type AnalysisInput = {
  currency: string;
  campaigns: { id: string; name: string; status: string; spend: number; metaLeads: number }[];
  funnel: Funnel;
  /** A Meta não respondeu agora (dado de até 24 h) ou a lista veio cortada. */
  metaPartial: boolean;
};

export type Funnels = {
  leads: number; qualified: number; pending: number; discarded: number; scheduled: number; scheduledUnqualified: number;
  done: number; noShow: number; won: number; wonValueCents: number; recent: number; returning: number;
  views: number; starts: number; completes: number;
};
export type CampaignMetrics = Funnels & {
  spend: number; metaLeads: number;
  cpl: number | null; formRate: number | null; qualificationRate: number | null;
  costPerQualified: number | null; costPerScheduled: number | null; costPerWon: number | null;
};
export type Source = "Meta" | "Formulários" | "CRM" | "Cálculo";
export type Evidence = { id: string; label: string; value: string; source: Source };
export type ProblemId =
  | "attribution" | "no_leads" | "cpl_misleading" | "costly_qualified" | "quality" | "pending" | "form" | "scheduling" | "no_show" | "no_conversion" | "crm_inconsistent";
export type Problem = { id: ProblemId; severity: "high" | "medium"; text: string; evidence: string[] };
export type Cause = { problem: ProblemId; hypothesis: string; check: string };
export type Recommendation = { problem: ProblemId | null; action: string; impact: string };
export type Confidence = { level: "high" | "medium" | "low"; reasons: string[] };
export type Verdict = "better" | "ok" | "attention" | "worse" | "inconclusive";
export type CampaignAnalysis = {
  id: string; name: string; status: string; matchedBy: MatchKind[]; metrics: CampaignMetrics; verdict: Verdict; diagnosis: string[];
  problems: Problem[]; causes: Cause[]; recommendations: Recommendation[]; confidence: Confidence; evidence: Evidence[];
};
export type AnalysisResult = {
  version: 1; currency: string; totals: CampaignMetrics; campaigns: CampaignAnalysis[];
  /** Leads do período cuja campanha não é desta conta, ou que não têm campanha. */
  unmatched: { label: string; leads: number }[]; withoutCampaign: number;
  metaPartial: boolean;
};

const EMPTY: Funnels = {
  leads: 0, qualified: 0, pending: 0, discarded: 0, scheduled: 0, scheduledUnqualified: 0, done: 0, noShow: 0, won: 0, wonValueCents: 0, recent: 0, returning: 0,
  views: 0, starts: 0, completes: 0,
};
const add = (to: Funnels, from: Partial<Funnels>) => {
  for (const [k, v] of Object.entries(from) as [keyof Funnels, number][]) to[k] += v;
};
const ratio = (a: number, b: number) => (b > 0 ? a / b : null);
/** Custo sem nenhum resultado não existe: não é zero nem infinito. */
const withRates = (f: Funnels, spend: number, metaLeads: number): CampaignMetrics => ({
  ...f, spend, metaLeads,
  cpl: ratio(spend, f.leads), formRate: ratio(f.completes, f.views), qualificationRate: ratio(f.qualified, f.leads),
  costPerQualified: ratio(spend, f.qualified), costPerScheduled: ratio(spend, f.scheduled), costPerWon: ratio(spend, f.won),
});

export const percent = (v: number | null) => (v === null ? "—" : `${(v * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`);
const times = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
const count = (n: number, one: string, many: string) => `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`;

/** Parte dos leads da Meta que chegou ao CRM com esta campanha. null: a Meta não informou leads. */
const coverage = (m: CampaignMetrics) => (m.metaLeads > 0 ? m.leads / m.metaLeads : null);
const LOW_COVERAGE = 0.7;
const isTraceable = (m: CampaignMetrics) => (coverage(m) ?? 1) >= LOW_COVERAGE;

export function analyze({ currency, campaigns, funnel, metaPartial }: AnalysisInput): AnalysisResult {
  const match = createMatcher(campaigns);
  const byCampaign = new Map(campaigns.map((c) => [c.id, { funnel: { ...EMPTY }, by: new Set<MatchKind>(), reasons: new Map<string, number>() }]));
  const unmatched = new Map<string, number>();
  let withoutCampaign = 0;

  for (const g of funnel.leads) {
    const found = match(g);
    if (found) {
      const c = byCampaign.get(found.id)!;
      c.by.add(found.by);
      add(c.funnel, {
        leads: g.leads, qualified: g.qualified, pending: g.pending, discarded: g.discarded, scheduled: g.scheduled, scheduledUnqualified: g.scheduled_unqualified,
        done: g.done, noShow: g.no_show, won: g.won, wonValueCents: g.won_value_cents, recent: g.recent,
      });
    } else if (g.utm_campaign || g.utm_id) {
      const label = g.utm_campaign ?? `ID ${g.utm_id}`;
      unmatched.set(label, (unmatched.get(label) ?? 0) + g.leads);
    } else withoutCampaign += g.leads;
  }
  for (const g of funnel.visits) {
    const found = match(g);
    if (found) add(byCampaign.get(found.id)!.funnel, { views: g.views, starts: g.starts, completes: g.completes });
  }
  for (const g of funnel.returning) {
    const found = match(g);
    if (found) add(byCampaign.get(found.id)!.funnel, { returning: g.total });
  }
  for (const g of funnel.reasons) {
    const reasons = byCampaign.get(match(g)?.id ?? "")?.reasons;
    reasons?.set(g.reason, (reasons.get(g.reason) ?? 0) + g.total);
  }

  const active = campaigns
    .map((c) => ({ ...c, ...byCampaign.get(c.id)!, metrics: withRates(byCampaign.get(c.id)!.funnel, c.spend, c.metaLeads) }))
    .filter((c) => c.spend > 0 || c.metrics.leads > 0 || c.metrics.views > 0);
  const pool = (items: typeof active) => {
    const total = { ...EMPTY };
    for (const i of items) add(total, i.funnel);
    return withRates(total, items.reduce((t, i) => t + i.spend, 0), items.reduce((t, i) => t + i.metaLeads, 0));
  };

  return {
    version: 1, currency, metaPartial, withoutCampaign,
    totals: pool(active),
    unmatched: [...unmatched].map(([label, leads]) => ({ label, leads })).sort((a, b) => b.leads - a.leads),
    campaigns: active
      .map((c) => {
        // Só compara com campanhas pagas cujos leads chegam ao CRM: as demais pareceriam piores do que são.
        const others = active.filter((o) => o.id !== c.id && o.spend > 0 && isTraceable(o.metrics));
        return {
          id: c.id, name: c.name, status: c.status, matchedBy: [...c.by],
          ...analyzeCampaign(c.metrics, others.length ? pool(others) : null, [...c.reasons].sort((a, b) => b[1] - a[1])[0] ?? null, { currency, metaPartial, byName: c.by.has("name") }),
        };
      })
      .sort((a, b) => b.metrics.spend - a.metrics.spend || a.name.localeCompare(b.name, "pt-BR")),
  };
}

/** Entre o cenário favorável e o desfavorável, fica com o mais próximo de "sem diferença". */
function doubtful(favorable: number | null, unfavorable: number | null): number | null {
  if (favorable === null || unfavorable === null) return null;
  return favorable < 0 ? favorable : unfavorable > 0 ? unfavorable : 0;
}

type Context = { currency: string; metaPartial: boolean; byName: boolean };
type Conclusions = Omit<CampaignAnalysis, "id" | "name" | "status" | "matchedBy">;

function analyzeCampaign(m: CampaignMetrics, others: CampaignMetrics | null, topReason: [string, number] | null, ctx: Context): Conclusions {
  const money = moneyFormatter(ctx.currency);
  const evidence = collectEvidence(m, others, topReason, money);
  const problems: Problem[] = [];
  const causes: Cause[] = [];
  const recommendations: Recommendation[] = [];
  const has = (id: ProblemId) => problems.some((p) => p.id === id);

  const covered = coverage(m);
  const traceable = isTraceable(m);
  const evaluated = m.qualified + m.discarded;
  // Lead que não chegou ao CRM falta também entre os qualificados: não compara o que está incompleto.
  const rival = traceable ? others : null;
  const cplZ = rival && compareYield(m.leads, m.spend, rival.leads, rival.spend);
  // Lead sem avaliação não é lead ruim. Só diz "pior" se continuar pior supondo que os
  // pendentes qualifiquem como os já avaliados, e "melhor" se resistir ao mesmo favor às outras.
  const usualRate = rival ? (ratio(m.qualified + rival.qualified, evaluated + rival.qualified + rival.discarded) ?? 0) : 0;
  const expected = (x: CampaignMetrics) => x.qualified + x.pending * usualRate;
  const qualifiedZ = rival && doubtful(compareYield(expected(m), m.spend, rival.qualified, rival.spend), compareYield(m.qualified, m.spend, expected(rival), rival.spend));
  const qualityZ = rival && doubtful(compareRates(expected(m), m.leads, rival.qualified, rival.leads), compareRates(m.qualified, m.leads, expected(rival), rival.leads));
  const formZ = others && compareRates(m.completes, m.views, others.completes, others.views);
  const scheduleZ = rival && compareRates(m.scheduled, m.qualified, rival.scheduled, rival.qualified);
  const lower = (z: number | null) => z !== null && z <= -SIGNIFICANT;
  const higher = (z: number | null) => z !== null && z >= SIGNIFICANT;

  /* ------------------------------------------------------- problemas medidos */
  if (m.metaLeads >= 5 && !traceable) {
    problems.push({
      id: "attribution", severity: "high", evidence: ["meta_leads", "leads", "coverage", ...(m.returning ? ["returning"] : [])],
      text: `A Meta informa ${count(m.metaLeads, "lead", "leads")}, mas só ${m.leads} no CRM ${m.leads === 1 ? "está ligado" : "estão ligados"} a esta campanha. Os custos por resultado aparecem maiores do que são.`,
    });
    causes.push(
      { problem: "attribution", hypothesis: "Os anúncios não levam os parâmetros da campanha no link.", check: "Abra o anúncio na Meta e veja se “Parâmetros de URL” tem utm_id e utm_campaign." },
      { problem: "attribution", hypothesis: "Parte dos leads vem do formulário instantâneo da própria Meta, que não passa pelos formulários do Nass OS.", check: "Veja no conjunto de anúncios se o local de conversão é “Formulários instantâneos”." },
      { problem: "attribution", hypothesis: "A Meta está contando o mesmo envio mais de uma vez, ou outro evento de lead do site.", check: "No Gerenciador de Eventos, confira a deduplicação do evento Lead." },
    );
    recommendations.push({ problem: "attribution", action: "Antes de mudar o orçamento, inclua os parâmetros de URL nos anúncios e refaça a análise com os leads novos.", impact: "Não muda o resultado da campanha. Permite medir a qualidade, que hoje não é conhecida." });
  }

  if (m.spend > 0 && m.leads === 0 && m.metaLeads === 0) {
    const wouldBe = others?.cpl ? m.spend / others.cpl : null;
    // Com 3 ou mais esperados, zero por acaso tem menos de 5% de chance (e⁻³).
    if (wouldBe !== null && wouldBe >= 3) {
      problems.push({ id: "no_leads", severity: "high", evidence: ["spend", "leads", "meta_leads", "others_cpl"], text: `Gastou ${money(m.spend)} sem nenhum lead. Com o CPL das outras campanhas, seriam cerca de ${Math.round(wouldBe)}.` });
      causes.push(
        { problem: "no_leads", hypothesis: "A campanha tem outro objetivo, como alcance ou tráfego.", check: "Confira o objetivo na aba Campanhas." },
        { problem: "no_leads", hypothesis: "O link ou o formulário não está funcionando.", check: "Abra o anúncio no celular e faça o caminho completo até o envio." },
      );
      recommendations.push({ problem: "no_leads", action: "Confira o objetivo e teste o link do anúncio. Se o objetivo for gerar leads, avalie pausar até achar a causa.", impact: "Evita repetir um gasto sem lead registrado. O ganho depende da causa." });
    }
  }

  if (m.pending >= 5 && m.pending / m.leads > 0.3) {
    problems.push({
      id: "pending", severity: "medium", evidence: ["pending", "leads", "qualification_range"],
      text: `${m.pending} de ${m.leads} leads ainda não foram qualificados nem descartados no CRM. A taxa de qualificação de hoje é parcial.`,
    });
    causes.push(
      { problem: "pending", hypothesis: "O atendimento ainda não falou com esses leads.", check: "Abra a Lista, filtre pela campanha e veja quem está sem histórico de contato." },
      { problem: "pending", hypothesis: "O contato aconteceu, mas a etapa não foi atualizada no CRM.", check: "Pergunte a quem atende e compare com as conversas." },
    );
    recommendations.push({
      problem: "pending", action: "Atualize a etapa desses leads antes de decidir sobre a campanha.",
      impact: `O custo por qualificado hoje é ${money(m.costPerQualified)}. Se todos os pendentes forem qualificados, cai para ${money(m.spend / (m.qualified + m.pending))}; se nenhum for, ${m.qualified ? "continua o mesmo" : "continua sem nenhum qualificado"}.`,
    });
  }

  const mostlyDiscarded = evaluated >= 10 && m.discarded / evaluated > 0.5;
  if (traceable && (lower(qualityZ) || mostlyDiscarded)) {
    problems.push({
      id: "quality", severity: lower(qualityZ) ? "high" : "medium",
      evidence: ["qualified", "discarded", "leads", "qualification_rate", ...(lower(qualityZ) ? ["others_qualification"] : []), ...(topReason ? ["top_reason"] : [])],
      text: lower(qualityZ)
        ? `Qualifica menos que as outras campanhas: ${percent(m.qualificationRate)} dos leads, contra ${percent(rival!.qualificationRate)}. A diferença é maior do que o acaso explicaria.`
        : `A maior parte dos leads avaliados foi descartada: ${m.discarded} de ${evaluated}.`,
    });
    causes.push(
      { problem: "quality", hypothesis: "O público ou a oferta do anúncio atrai quem não tem o perfil do cliente.", check: "Compare a qualificação por conjunto e por anúncio, e leia os motivos de perda no CRM." },
      { problem: "quality", hypothesis: "O formulário não filtra: quem não tem perfil consegue enviar do mesmo jeito.", check: "Veja se há perguntas de perfil, como procedimento, prazo ou cidade." },
      { problem: "quality", hypothesis: "O contato demorou e o lead esfriou.", check: "No histórico de alguns leads descartados, compare a hora do envio com a do primeiro contato." },
    );
    const target = rival?.qualificationRate ?? 0;
    const gain = Math.round(m.leads * target);
    recommendations.push({
      problem: "quality",
      action: topReason ? `Comece pelo motivo de perda mais registrado (“${topReason[0]}”) e ajuste público, oferta ou perguntas do formulário por ele.` : "Registre o motivo de perda no CRM e teste uma pergunta de perfil no formulário.",
      impact: lower(qualityZ)
        ? `Se a qualificação chegasse à das outras campanhas, os mesmos ${m.leads} leads dariam cerca de ${gain} qualificados em vez de ${m.qualified}, a ${money(m.spend / gain)} cada. Uma pergunta a mais também pode reduzir o total de leads.`
        : "Não dá para estimar: falta outra campanha com dados suficientes para comparar.",
    });
  }

  if (m.leads > 0 && lower(qualifiedZ)) {
    problems.push({
      id: "costly_qualified", severity: "high", evidence: ["spend", "qualified", "cost_qualified", "others_cost_qualified"],
      text: `Cada real investido trouxe menos leads qualificados que nas outras campanhas: ${m.costPerQualified === null ? "nenhum até agora" : `${money(m.costPerQualified)} por qualificado`}, contra ${money(rival!.costPerQualified)}.`,
    });
    recommendations.push({
      problem: "costly_qualified", action: "Não aumente o orçamento agora. Se os ajustes não melhorarem a qualificação, considere mover parte da verba para as campanhas com menor custo por qualificado.",
      impact: `No custo atual das outras campanhas, ${money(m.spend)} equivalem a cerca de ${Math.round(m.spend / rival!.costPerQualified!)} qualificados, contra ${m.qualified} aqui. O custo delas pode subir com mais verba.`,
    });
    if (!has("quality")) causes.push({ problem: "costly_qualified", hypothesis: "O lead desta campanha custa mais para chegar, por público disputado ou anúncio com pouco interesse.", check: "Compare CPM e CTR com os das outras campanhas na aba Campanhas." });
  }

  // O caso central: o CPL parece bom e o resultado não acompanha.
  if (higher(cplZ) && (lower(qualifiedZ) || lower(qualityZ))) {
    problems.unshift({
      id: "cpl_misleading", severity: "high", evidence: ["cpl", "others_cpl", "cost_qualified", "others_cost_qualified", "qualification_rate"],
      text: `O CPL engana: ${money(m.cpl)} é menor que os ${money(rival!.cpl)} das outras campanhas, mas ${lower(qualifiedZ) ? "o lead qualificado sai mais caro" : "a vantagem não aparece com clareza no custo por qualificado"} (${money(m.costPerQualified)}, contra ${money(rival!.costPerQualified)}).`,
    });
  }

  if (lower(formZ)) {
    problems.push({
      id: "form", severity: "medium", evidence: ["views", "starts", "completes", "form_rate", "others_form_rate"],
      text: `O formulário converte menos com o público desta campanha: ${percent(m.formRate)} das visitas, contra ${percent(others!.formRate)} nas outras.`,
    });
    causes.push(
      { problem: "form", hypothesis: "O anúncio promete algo diferente do que o formulário mostra.", check: "Leia o anúncio e a tela inicial em sequência." },
      { problem: "form", hypothesis: "As pessoas desistem em alguma pergunta.", check: `${m.starts} começaram e ${m.completes} concluíram. Veja em Respostas em que ponto param as incompletas.` },
    );
    recommendations.push({ problem: "form", action: "Alinhe a tela inicial com o anúncio e revise a ordem das perguntas.", impact: `Com a conversão das outras campanhas, as mesmas ${m.views} visitas dariam cerca de ${Math.round(m.views * others!.formRate!)} envios em vez de ${m.completes}.` });
  }

  if (lower(scheduleZ) || (traceable && m.qualified >= 10 && m.scheduled === 0)) {
    problems.push({
      id: "scheduling", severity: "medium", evidence: ["qualified", "scheduled", ...(lower(scheduleZ) ? ["others_scheduling"] : [])],
      text: m.scheduled === 0 ? `Nenhum dos ${m.qualified} qualificados tem agendamento registrado.` : `Só ${m.scheduled} de ${m.qualified} qualificados agendaram, proporção menor que a das outras campanhas.`,
    });
    causes.push(
      { problem: "scheduling", hypothesis: "Os agendamentos são feitos fora do CRM.", check: "Compare com a agenda da clínica." },
      { problem: "scheduling", hypothesis: "Há dificuldade para marcar: horários, preço ou demora na resposta.", check: "Leia as observações dos qualificados sem agendamento." },
    );
    recommendations.push({ problem: "scheduling", action: "Registre todos os agendamentos no CRM e retome os qualificados que não marcaram.", impact: `Cada agendamento a mais entre os ${Math.max(m.qualified - m.scheduled, 0)} qualificados restantes reduz o custo por agendamento sem gastar mais em anúncio.` });
  }

  const attended = m.done + m.noShow;
  if (m.noShow >= 3 && m.noShow / attended >= 0.3) {
    problems.push({ id: "no_show", severity: "medium", evidence: ["done", "no_show"], text: `${m.noShow} de ${attended} leads com horário já encerrado não compareceram.` });
    causes.push({ problem: "no_show", hypothesis: "Falta confirmação perto do horário.", check: "Veja se há contato registrado na véspera." });
    recommendations.push({ problem: "no_show", action: "Confirme os agendamentos na véspera e ofereça remarcação.", impact: `Até ${m.noShow} atendimentos recuperáveis no período, no melhor caso.` });
  }

  if (m.done >= 5 && m.won === 0) {
    problems.push({ id: "no_conversion", severity: "medium", evidence: ["done", "won"], text: `${m.done} atendimentos realizados e nenhuma conversão registrada no CRM.` });
    causes.push(
      { problem: "no_conversion", hypothesis: "As vendas aconteceram, mas não foram lançadas no CRM.", check: "Confirme com o cliente quem fechou." },
      { problem: "no_conversion", hypothesis: "O ciclo de decisão é mais longo que o período analisado.", check: "Refaça a análise do mesmo período daqui a algumas semanas." },
    );
    recommendations.push({ problem: "no_conversion", action: "Mova para “Convertido” quem já fechou, com o valor.", impact: "Não muda o resultado. Permite medir o custo por conversão, hoje desconhecido." });
  }

  if (m.scheduledUnqualified > 0) {
    problems.push({ id: "crm_inconsistent", severity: "medium", evidence: ["scheduled_unqualified"], text: `${count(m.scheduledUnqualified, "lead tem", "leads têm")} agendamento, mas não ${m.scheduledUnqualified === 1 ? "passou" : "passaram"} por etapa qualificada. A qualificação real pode ser maior.` });
    recommendations.push({ problem: "crm_inconsistent", action: "Corrija a etapa desses leads no funil.", impact: `A taxa de qualificação pode subir para até ${percent((m.qualified + m.scheduledUnqualified) / m.leads)}.` });
  }

  /* --------------------------------------------------------------- confiança */
  const doubts: { low: boolean; text: string }[] = [];
  if (m.leads < 10) doubts.push({ low: true, text: `Só ${count(m.leads, "lead", "leads")} no CRM: qualquer taxa pode mudar muito com poucos leads a mais.` });
  else if (m.leads < 30) doubts.push({ low: false, text: `Amostra pequena, de ${m.leads} leads.` });
  if (covered !== null && m.metaLeads >= 5) {
    if (!traceable) doubts.push({ low: true, text: `Só ${percent(covered)} dos leads informados pela Meta estão ligados à campanha no CRM.` });
    else if (covered < 0.9 || covered > 1.1) doubts.push({ low: false, text: `A Meta informa ${m.metaLeads} leads e o CRM tem ${m.leads}.` });
  }
  if (m.leads > 0 && m.pending / m.leads > 0.5) doubts.push({ low: true, text: "Mais da metade dos leads ainda não foi avaliada." });
  else if (m.leads > 0 && m.pending / m.leads > 0.25) doubts.push({ low: false, text: `${m.pending} leads ainda não foram avaliados.` });
  if (m.leads > 0 && m.recent / m.leads > 0.5) doubts.push({ low: false, text: "Mais da metade dos leads chegou nos últimos 7 dias e ainda pode avançar no funil." });
  if (m.scheduledUnqualified > 0) doubts.push({ low: false, text: "Há etapas desatualizadas no CRM." });
  if (ctx.byName) doubts.push({ low: false, text: "Há leads ligados à campanha pelo nome, não pelo ID." });
  if (ctx.metaPartial) doubts.push({ low: false, text: "Os dados da Meta estavam desatualizados ou incompletos no momento da análise." });
  if (m.leads > 0 && !rival) doubts.push({ low: false, text: others ? "Sem comparação com as outras campanhas, porque faltam leads desta no CRM." : "Não há outra campanha com leads rastreáveis para comparar." });
  const level: Confidence["level"] = doubts.some((d) => d.low) ? "low" : doubts.length ? "medium" : "high";
  const confidence: Confidence = {
    level,
    reasons: doubts.length ? doubts.map((d) => d.text) : [`${m.leads} leads, quase todos avaliados, com números da Meta e do CRM próximos.`],
  };

  /* ------------------------------------------------------------- diagnóstico */
  const diagnosis: string[] = [];
  if (m.leads === 0) {
    diagnosis.push(m.spend > 0 ? `Investiu ${money(m.spend)} e nenhum lead no CRM está ligado a ela. Não é possível avaliar a qualidade.` : "Sem investimento e sem leads no período.");
  } else {
    const spent = m.spend > 0 ? `${money(m.spend)} trouxeram ${count(m.leads, "lead", "leads")}, a ${money(m.cpl)} cada.` : `Sem investimento no período, mas com ${count(m.leads, "lead", "leads")}.`;
    const more = m.costPerQualified && m.cpl && m.spend > 0 ? `: cada qualificado custou ${money(m.costPerQualified)}, ${times(m.costPerQualified / m.cpl)} vezes o CPL` : "";
    diagnosis.push(`${spent} ${m.qualified === 0 ? "Nenhum foi qualificado até agora." : `Destes, ${m.qualified} ${m.qualified === 1 ? "foi qualificado" : "foram qualificados"} (${percent(m.qualificationRate)})${more}.`}`);
    if (!traceable) diagnosis.push("Como faltam leads desta campanha no CRM, esses custos são o teto: o valor real tende a ser menor.");
    if (has("cpl_misleading")) diagnosis.push("O CPL baixo, sozinho, daria a impressão errada: a qualidade dos leads é menor que a das outras campanhas.");
    else if (lower(cplZ) && !lower(qualifiedZ) && m.qualified > 0) diagnosis.push(`O CPL é mais alto que o das outras campanhas, mas ${higher(qualifiedZ) ? "o lead qualificado sai mais barato" : "o custo por qualificado não é claramente pior"}. O CPL sozinho não justifica cortá-la.`);
    else if (higher(qualifiedZ)) diagnosis.push(`O custo por qualificado é menor que o das outras campanhas (${money(rival!.costPerQualified)}), e a diferença é maior do que o acaso explicaria.`);
    else if (qualifiedZ !== null && !lower(qualifiedZ)) diagnosis.push(`A diferença de custo por qualificado para as outras campanhas (${money(rival!.costPerQualified)}) ainda pode ser acaso.`);
    diagnosis.push(
      `${m.scheduled === 0 ? "Nenhum agendamento registrado" : `${count(m.scheduled, "lead agendou", "leads agendaram")}${m.spend > 0 ? `, a ${money(m.costPerScheduled)} cada` : ""}`}; ${m.won === 0 ? "nenhuma conversão registrada" : `${count(m.won, "conversão registrada", "conversões registradas")}${m.spend > 0 ? `, a ${money(m.costPerWon)} cada` : ""}`}.`,
    );
  }

  const verdict: Verdict =
    level === "low" ? (has("no_leads") ? "attention" : "inconclusive") : lower(qualifiedZ) ? "worse" : problems.length ? "attention" : higher(qualifiedZ) ? "better" : "ok";
  if (verdict === "better") recommendations.push({ problem: null, action: "Mantenha. Se quiser escalar, aumente a verba aos poucos e refaça a análise.", impact: "Não dá para prever o custo com mais verba: ele costuma mudar." });

  return { metrics: m, verdict, diagnosis, problems, causes, recommendations, confidence, evidence };
}

function collectEvidence(m: CampaignMetrics, others: CampaignMetrics | null, topReason: [string, number] | null, money: (v: number | null) => string): Evidence[] {
  const list: (Evidence | null)[] = [];
  const put = (id: string, label: string, value: string, source: Source) => list.push({ id, label, value, source });
  const n = (v: number) => v.toLocaleString("pt-BR");
  put("spend", "Investimento", money(m.spend), "Meta");
  put("meta_leads", "Leads informados pela Meta", n(m.metaLeads), "Meta");
  put("leads", "Leads no CRM ligados à campanha", n(m.leads), "CRM");
  if (coverage(m) !== null) put("coverage", "Leads da Meta encontrados no CRM", percent(coverage(m)), "Cálculo");
  if (m.returning) put("returning", "Contatos antigos que responderam de novo", n(m.returning), "CRM");
  put("cpl", "CPL (investimento ÷ leads no CRM)", money(m.cpl), "Cálculo");
  put("views", "Visitas ao formulário com esta campanha", m.views ? n(m.views) : "sem registro", "Formulários");
  if (m.views) {
    put("starts", "Começaram a responder", n(m.starts), "Formulários");
    put("completes", "Concluíram", n(m.completes), "Formulários");
    put("form_rate", "Conversão do formulário (concluíram ÷ visitas)", percent(m.formRate), "Cálculo");
  }
  put("qualified", "Leads qualificados", n(m.qualified), "CRM");
  put("discarded", "Perdidos sem qualificar", n(m.discarded), "CRM");
  put("pending", "Ainda sem avaliação", n(m.pending), "CRM");
  put("qualification_rate", "Taxa de qualificação", percent(m.qualificationRate), "Cálculo");
  if (m.leads) put("qualification_range", "Faixa provável da taxa (95%)", likelyRange(m.qualified, m.leads).map(percent).join(" a "), "Cálculo");
  put("cost_qualified", "Custo por lead qualificado", money(m.costPerQualified), "Cálculo");
  put("scheduled", "Leads com agendamento", n(m.scheduled), "CRM");
  if (m.scheduledUnqualified) put("scheduled_unqualified", "Agendados fora de etapa qualificada", n(m.scheduledUnqualified), "CRM");
  put("cost_scheduled", "Custo por agendamento", money(m.costPerScheduled), "Cálculo");
  put("done", "Compareceram", n(m.done), "CRM");
  put("no_show", "Faltaram", n(m.noShow), "CRM");
  put("won", "Conversões registradas", n(m.won), "CRM");
  if (m.wonValueCents) put("won_value", "Valor convertido", moneyFormatter("BRL")(m.wonValueCents / 100), "CRM");
  if (topReason) put("top_reason", "Motivo de perda mais registrado", `${topReason[0]} (${n(topReason[1])})`, "CRM");
  if (others) {
    put("others_cpl", "CPL das outras campanhas", money(others.cpl), "Cálculo");
    put("others_qualification", "Taxa de qualificação das outras", `${percent(others.qualificationRate)} de ${n(others.leads)} leads`, "Cálculo");
    put("others_cost_qualified", "Custo por qualificado das outras", money(others.costPerQualified), "Cálculo");
    put("others_scheduling", "Qualificados que agendaram nas outras", percent(ratio(others.scheduled, others.qualified)), "Cálculo");
    if (others.views) put("others_form_rate", "Conversão do formulário das outras", percent(others.formRate), "Cálculo");
  }
  return list.filter((e): e is Evidence => e !== null);
}
