import "server-only";
import type { ClientSession, MemberSession } from "@/lib/auth";
import { APP_TIME_ZONE } from "@/lib/format";
import { getAdsView, type AdAccount } from "@/modules/ads/data";
import { dateRange, todayIn, type AdsFilters } from "@/modules/ads/filters";
import { MetaError } from "@/modules/ads/graph";
import { campaignResults, totalsByCurrency, type AgencyNumbers, type AdTotals, type Campaign, type CampaignResult, type ClientNumbers } from "./metrics";

type Period = Pick<AdsFilters, "period" | "from" | "to">;
export const panelRange = (filters: Period) => dateRange(filters, todayIn(APP_TIME_ZONE));

/** O painel soma muitas contas: aceita dado de até uma hora para poupar o limite da Meta. */
const PANEL_FRESH_MS = 60 * 60_000;
const PARALLEL = 4;

type AccountAds = { account: AdAccount; campaigns: Campaign[]; fetchedAt: string | null; problem: MetaError["kind"] | null; partial: boolean };

/** Uma conta fora do ar não derruba o painel: sai da soma e é avisada. */
async function loadAccount(account: AdAccount, filters: Period): Promise<AccountAds> {
  try {
    const view = await getAdsView(account, { period: filters.period, from: filters.from, to: filters.to }, new Date(), PANEL_FRESH_MS);
    return {
      account, fetchedAt: view.fetchedAt, problem: null, partial: view.truncated || view.stale !== null,
      campaigns: view.rows.map((r) => ({ id: r.id, name: r.name, status: r.status, currency: account.currency, spend: r.metrics.spend, metaLeads: r.metrics.leads })),
    };
  } catch (error) {
    if (!(error instanceof MetaError)) throw error;
    return { account, campaigns: [], fetchedAt: null, problem: error.kind, partial: false };
  }
}

async function loadAccounts(accounts: AdAccount[], filters: Period): Promise<AccountAds[]> {
  const results = new Array<AccountAds>(accounts.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(PARALLEL, accounts.length) }, async () => {
    while (next < accounts.length) {
      const i = next++;
      results[i] = await loadAccount(accounts[i], filters);
    }
  }));
  return results;
}

export type AdsSummary = {
  accounts: number; campaigns: CampaignResult[]; totals: AdTotals[];
  /** Dado mais antigo entre as contas somadas. */
  fetchedAt: string | null; partial: string[]; problems: { name: string; kind: MetaError["kind"] }[];
};
function summarize(loaded: AccountAds[], campaigns: CampaignResult[]): AdsSummary {
  return {
    accounts: loaded.length, campaigns, totals: totalsByCurrency(campaigns),
    fetchedAt: loaded.flatMap((l) => l.fetchedAt ?? []).sort()[0] ?? null,
    partial: loaded.filter((l) => l.partial).map((l) => l.account.name),
    problems: loaded.flatMap((l) => (l.problem ? [{ name: l.account.name, kind: l.problem }] : [])),
  };
}

export type PortfolioClient = { id: string; name: string; slug: string; status: string; numbers: ClientNumbers; ads: AdsSummary };

export async function getAgencyPanel({ supabase, access }: MemberSession, filters: Period) {
  const { since, until } = panelRange(filters);
  const [panel, accounts] = await Promise.all([
    supabase.rpc("agency_panel", { p_since: since, p_until: until }),
    supabase.from("ad_accounts").select("*").order("name"),
  ]);
  if (panel.error) throw panel.error;
  if (accounts.error) throw accounts.error;
  const numbers = panel.data as unknown as AgencyNumbers;
  const ids = new Set(numbers.clients.map((c) => c.id));
  const loaded = await loadAccounts(accounts.data.filter((a) => a.client_id !== null && ids.has(a.client_id)), filters);

  const clients = numbers.clients.flatMap((n): PortfolioClient[] => {
    const client = access.find((c) => c.clientId === n.id);
    if (!client) return [];
    const own = loaded.filter((l) => l.account.client_id === n.id);
    return [{ id: n.id, name: client.name, slug: client.slug, status: client.status, numbers: n, ads: summarize(own, campaignResults(own.flatMap((l) => l.campaigns), n.funnel)) }];
  });
  clients.sort((a, b) => (b.ads.totals[0]?.spend ?? 0) - (a.ads.totals[0]?.spend ?? 0) || a.name.localeCompare(b.name, "pt-BR"));
  return { since, until, numbers, clients, ads: summarize(loaded, clients.flatMap((c) => c.ads.campaigns)) };
}
export type AgencyPanel = Awaited<ReturnType<typeof getAgencyPanel>>;

/** Resumo de um cliente. Sem ads.read, nada da Meta é consultado. */
export async function getClientPanel({ supabase, client, can }: Pick<ClientSession, "supabase" | "client" | "can">, filters: Period) {
  const { since, until } = panelRange(filters);
  const [panel, accounts] = await Promise.all([
    supabase.rpc("client_panel", { p_client: client.clientId, p_since: since, p_until: until }),
    can("ads.read") ? supabase.from("ad_accounts").select("*").eq("client_id", client.clientId).order("name") : null,
  ]);
  if (panel.error) throw panel.error;
  if (accounts?.error) throw accounts.error;
  const numbers = panel.data as unknown as ClientNumbers;
  const loaded = await loadAccounts(accounts?.data ?? [], filters);
  return { since, until, numbers, accounts: loaded.map((l) => l.account), ads: summarize(loaded, campaignResults(loaded.flatMap((l) => l.campaigns), numbers.funnel)) };
}

const LIST = 30;
/** Propostas e histórico de todos os clientes. A RLS limita ao que a pessoa pode ver. */
export async function getOptimizationPanel({ supabase }: MemberSession, since: string, until: string) {
  const now = new Date().toISOString();
  const from = `${since}T00:00:00-03:00`;
  const to = `${until}T23:59:59.999-03:00`;
  const [open, history, executed, alerts, tasks] = await Promise.all([
    supabase.from("optimizer_actions").select("*").eq("status", "proposed").gt("expires_at", now).order("expires_at").limit(500),
    supabase.from("optimizer_actions").select("*").in("status", ["rejected", "accepted", "executed", "failed", "uncertain", "undone"]).order("decided_at", { ascending: false }).limit(LIST),
    supabase.from("optimizer_actions").select("id", { count: "exact", head: true }).in("status", ["executed", "undone"]).neq("kind", "undo").gte("decided_at", from).lte("decided_at", to),
    supabase.rpc("orchestrator_alerts"),
    supabase.from("agent_tasks").select("id", { count: "exact", head: true }).eq("status", "waiting"),
  ]);
  for (const r of [open, history, executed, alerts, tasks]) if (r.error) throw r.error;
  return {
    // Com valor novo, muda a campanha e exige aprovação. Sem ele, é só conselho.
    approvals: open.data!.filter((a) => a.after !== null), advice: open.data!.filter((a) => a.after === null),
    history: history.data!, executed: executed.count ?? 0, alerts: alerts.data!, waitingTasks: tasks.count ?? 0,
  };
}
export type OptimizationPanel = Awaited<ReturnType<typeof getOptimizationPanel>>;
