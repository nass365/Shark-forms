import "server-only";
import { shiftDate } from "@/lib/responses/filters";
import { createAdminClient } from "@/lib/supabase/admin";
import { writesEnabled } from "@/modules/ads/config";
import { loadCredentials, markExpired, type AdAccount } from "@/modules/ads/data";
import { todayIn } from "@/modules/ads/filters";
import { graphList, MetaError, type Credentials } from "@/modules/ads/graph";
import { META_ERROR_TEXT } from "@/modules/ads/messages";
import { buildRows, currencyUnit, INSIGHT_FIELDS, parseInsights } from "@/modules/ads/model";
import { analyze } from "@/modules/analysis/engine";
import { createMatcher, type Funnel } from "@/modules/analysis/match";
import type { Json } from "@/types/database";
import { recommend, type AdItem, type AdsetItem, type CampaignItem, type EngineInput, type Quality, type Week } from "./engine";
import { executeAction } from "./execute";
import { AUTONOMOUS_KINDS, DEFAULT_SETTINGS, type ExecutableKind } from "./model";

type Raw = { id?: string; campaign_id?: string; adset_id?: string; effective_status?: string; learning_stage_info?: { status?: string } };
const DAYS = 28;

/** Quatro semanas fechadas: hoje fica fora, porque o dia ainda não terminou. */
async function collect(credentials: Credentials, account: AdAccount, since: string, until: string) {
  const node = `act_${account.meta_account_id}`;
  const range = { since, until };
  const [campaigns, adsets, ads, weekly, totals] = await Promise.all([
    graphList(credentials, `${node}/campaigns`, { fields: "id,name,effective_status,daily_budget,lifetime_budget" }),
    graphList(credentials, `${node}/adsets`, { fields: "id,name,campaign_id,effective_status,daily_budget,lifetime_budget,learning_stage_info{status}" }),
    graphList(credentials, `${node}/ads`, { fields: "id,name,adset_id,campaign_id,effective_status,creative{id,title,body,object_type,call_to_action_type}" }),
    graphList(credentials, `${node}/insights`, { level: "ad", fields: `ad_id,${INSIGHT_FIELDS}`, time_range: range, time_increment: 7 }),
    graphList(credentials, `${node}/insights`, { level: "campaign", fields: `campaign_id,${INSIGHT_FIELDS}`, time_range: range }),
  ]);
  const weeksByAd = new Map<string, Week[]>();
  for (const item of weekly.items as { date_start?: string }[]) {
    const [parsed] = parseInsights([item]);
    const index = item.date_start ? Math.floor((Date.parse(item.date_start) - Date.parse(since)) / (7 * 86_400_000)) : -1;
    if (!parsed?.ad_id || index < 0 || index > 3) continue;
    const weeks = weeksByAd.get(parsed.ad_id) ?? [null, null, null, null];
    weeks[index] = parsed.metrics;
    weeksByAd.set(parsed.ad_id, weeks);
  }
  const raw = (items: unknown[]) => new Map((items as Raw[]).map((i) => [i.id, i]));
  return {
    campaigns: buildRows("campaign", campaigns.items, parseInsights(totals.items), account.currency),
    adsets: buildRows("adset", adsets.items, [], account.currency), rawAdsets: raw(adsets.items),
    ads: buildRows("ad", ads.items, [], account.currency), rawAds: raw(ads.items), weeksByAd,
    partial: [campaigns, adsets, ads, weekly, totals].some((l) => l.truncated),
  };
}

const sumWeeks = (list: Week[][]): Week[] =>
  [0, 1, 2, 3].map((i) => {
    const found = list.map((w) => w[i]).filter((w): w is NonNullable<Week> => w !== null);
    if (!found.length) return null;
    const add = (key: "spend" | "impressions" | "reach" | "leads") => found.reduce((t, w) => t + w[key], 0);
    // Alcance não se soma entre anúncios: frequência e taxas ficam vazias aqui.
    return { spend: add("spend"), impressions: add("impressions"), reach: 0, leads: add("leads"), cpm: null, ctr: null, cpc: null, frequency: null, cpl: null };
  });

/**
 * Avalia uma conta e grava as propostas. Não altera nada na Meta. `account`
 * precisa ser do cliente: quem chama já conferiu a permissão.
 */
export async function evaluateAccount(account: AdAccount, origin: "manual" | "scheduled", userId: string | null, now = new Date()): Promise<string> {
  if (!account.client_id) throw new Error("conta sem cliente");
  const admin = createAdminClient();
  const clientId = account.client_id;
  const until = shiftDate(todayIn(account.timezone, now), -1);
  const since = shiftDate(until, 1 - DAYS);
  const save = async (extra: { p_actions?: Json; p_notes?: Json; p_error?: string }) => {
    const { data, error } = await admin.rpc("optimizer_save_run", { p_client: clientId, p_account: account.id, p_origin: origin, p_created_by: userId, p_since: since, p_until: until, ...extra });
    if (error) throw error;
    return data;
  };

  let data: Awaited<ReturnType<typeof collect>>;
  try {
    data = await collect(await loadCredentials(account.connection_id), account, since, until);
  } catch (e) {
    if (!(e instanceof MetaError)) throw e;
    if (e.kind === "expired" && e.code !== null) await markExpired(account.connection_id);
    await save({ p_error: META_ERROR_TEXT[e.kind] });
    throw e;
  }

  const args = { p_client: clientId, p_since: since, p_until: until, p_tz: account.timezone };
  const [funnel, quality, settings, rules] = await Promise.all([
    admin.rpc("optimizer_funnel", args),
    admin.rpc("optimizer_ad_quality", args),
    admin.from("optimizer_settings").select("*").eq("client_id", clientId).maybeSingle(),
    admin.from("optimizer_campaign_rules").select("*").eq("client_id", clientId),
  ]);
  for (const r of [funnel, quality, settings, rules]) if (r.error) throw r.error;

  const unit = currencyUnit(account.currency);
  const minor = (budget: { amount: number; period: string } | null) => (budget?.period === "daily" ? Math.round(budget.amount * unit) : null);
  const match = createMatcher(data.campaigns);
  const qualityByAd = new Map<string, Quality>();
  for (const q of quality.data ?? []) {
    const campaign = match(q)?.id;
    const named = data.ads.filter((a) => data.rawAds.get(a.id)?.campaign_id === campaign && a.name === q.utm_content);
    // Nome repetido na campanha: não dá para saber de qual anúncio é.
    if (!campaign || named.length !== 1) continue;
    const old = qualityByAd.get(named[0].id) ?? { leads: 0, qualified: 0, pending: 0 };
    qualityByAd.set(named[0].id, { leads: old.leads + q.leads, qualified: old.qualified + q.qualified, pending: old.pending + q.pending });
  }
  const none: Week[] = [null, null, null, null];
  const ads: AdItem[] = data.ads.flatMap((a) => {
    const raw = data.rawAds.get(a.id);
    return raw?.adset_id && raw.campaign_id
      ? [{ id: a.id, name: a.name, active: a.status === "ACTIVE", effectiveStatus: a.status, adsetId: raw.adset_id, campaignId: raw.campaign_id, creative: a.creative, weeks: data.weeksByAd.get(a.id) ?? none, quality: qualityByAd.get(a.id) ?? null }]
      : [];
  });
  const adsets: AdsetItem[] = data.adsets.flatMap((s) => {
    const raw = data.rawAdsets.get(s.id);
    return raw?.campaign_id
      ? [{ id: s.id, name: s.name, active: s.status === "ACTIVE", campaignId: raw.campaign_id, dailyBudget: minor(s.budget), learning: raw.learning_stage_info?.status === "LEARNING", weeks: sumWeeks(ads.filter((a) => a.adsetId === s.id).map((a) => a.weeks)) }]
      : [];
  });
  const campaigns: CampaignItem[] = data.campaigns.map((c) => ({ id: c.id, name: c.name, active: c.status === "ACTIVE", dailyBudget: minor(c.budget), weeks: sumWeeks(ads.filter((a) => a.campaignId === c.id).map((a) => a.weeks)) }));
  const analysis = analyze({
    currency: account.currency, metaPartial: data.partial, funnel: funnel.data as unknown as Funnel,
    campaigns: data.campaigns.map((c) => ({ id: c.id, name: c.name, status: c.status, spend: c.metrics.spend, metaLeads: c.metrics.leads })),
  });
  const input: EngineInput = { currency: account.currency, campaigns, adsets, ads, analysis: analysis.campaigns, settings: settings.data ?? DEFAULT_SETTINGS, rules: rules.data ?? [], partial: data.partial };
  const { proposals, notes } = recommend(input);
  return save({ p_actions: proposals as unknown as Json, p_notes: notes });
}

/**
 * Autonomia limitada: tenta cada proposta aberta do tipo autorizado. O banco
 * decide uma a uma; qualquer regra não atendida deixa a proposta esperando uma pessoa.
 */
export async function runAutonomy(account: AdAccount): Promise<number> {
  if (!writesEnabled() || !account.client_id) return 0;
  const admin = createAdminClient();
  const { data: settings, error } = await admin.from("optimizer_settings").select("mode").eq("client_id", account.client_id).maybeSingle();
  if (error) throw error;
  if (settings?.mode !== "autonomy") return 0;
  const { data: open, error: openError } = await admin.from("optimizer_actions").select("id, kind").eq("ad_account_id", account.id).eq("status", "proposed").order("created_at");
  if (openError) throw openError;
  let done = 0;
  for (const action of open.filter((a) => AUTONOMOUS_KINDS.includes(a.kind as ExecutableKind))) {
    const { data: blocked, error: claimError } = await admin.rpc("optimizer_claim_autonomous", { p_action: action.id });
    if (claimError) throw claimError;
    if (blocked) continue;
    const outcome = await executeAction(action.id);
    if (outcome.status !== "executed") break;
    done++;
  }
  return done;
}

/** Avaliação diária: só clientes que já salvaram as regras. As contas mais antigas primeiro. */
export async function runDaily(budgetMs = 40_000): Promise<{ evaluated: number; failed: number; executed: number }> {
  const started = Date.now();
  const admin = createAdminClient();
  const [clients, settings, accounts, runs] = await Promise.all([
    admin.from("clients").select("id").eq("status", "active"),
    admin.from("optimizer_settings").select("client_id"),
    admin.from("ad_accounts").select("*").eq("available", true),
    admin.from("optimizer_runs").select("ad_account_id, created_at").order("created_at", { ascending: false }).limit(500),
  ]);
  for (const r of [clients, settings, accounts, runs]) if (r.error) throw r.error;
  const active = new Set(clients.data!.map((c) => c.id));
  const enabled = new Set(settings.data!.map((s) => s.client_id).filter((id) => active.has(id)));
  const last = (id: string) => runs.data!.find((r) => r.ad_account_id === id)?.created_at ?? "";
  const queue = accounts.data!.filter((a) => a.client_id && enabled.has(a.client_id)).sort((a, b) => last(a.id).localeCompare(last(b.id)));
  const totals = { evaluated: 0, failed: 0, executed: 0 };
  for (const account of queue) {
    if (Date.now() - started > budgetMs) break;
    try {
      await evaluateAccount(account, "scheduled", null);
      totals.evaluated++;
      totals.executed += await runAutonomy(account);
    } catch (e) {
      // Um cliente com problema não impede os outros.
      totals.failed++;
      console.error("[otimização] avaliação diária:", e instanceof Error ? e.message : (e as { code?: string })?.code);
    }
  }
  return totals;
}
