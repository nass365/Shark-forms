import "server-only";
import type { ClientSession } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAdsView, type AdAccount } from "@/modules/ads/data";
import type { AdsFilters } from "@/modules/ads/filters";
import type { Json } from "@/types/database";
import { analyze, type AnalysisResult } from "./engine";
import type { Funnel } from "./match";

type Session = Pick<ClientSession, "supabase" | "client" | "user">;

/** `account` precisa vir de listClientAdAccounts e a permissão ads.analyze já conferida. */
export async function runAnalysis({ supabase, client, user }: Session, account: AdAccount, { period, from, to }: Pick<AdsFilters, "period" | "from" | "to">, now = new Date()): Promise<string> {
  const view = await getAdsView(account, { period, from, to }, now);
  const { data: funnel, error } = await supabase.rpc("campaign_funnel", { p_client: client.clientId, p_since: view.since, p_until: view.until, p_tz: account.timezone });
  if (error) throw error;

  const result = analyze({
    currency: account.currency,
    campaigns: view.rows.map((r) => ({ id: r.id, name: r.name, status: r.status, spend: r.metrics.spend, metaLeads: r.metrics.leads })),
    funnel: funnel as unknown as Funnel,
    metaPartial: view.truncated || view.stale !== null,
  });
  const saved = await createAdminClient()
    .from("campaign_analyses")
    .insert({ client_id: client.clientId, ad_account_id: account.id, account_name: account.name, since: view.since, until: view.until, payload: result as unknown as Json, created_by: user.id })
    .select("id")
    .single();
  if (saved.error) throw saved.error;
  return saved.data.id;
}

export type StoredAnalysis = {
  id: string; ad_account_id: string | null; account_name: string; since: string; until: string; created_at: string; author: string; result: AnalysisResult;
};
export const HISTORY_SIZE = 30;

export async function listAnalyses({ supabase, client }: Session): Promise<StoredAnalysis[]> {
  const { data, error } = await supabase.from("campaign_analyses").select("*").eq("client_id", client.clientId).order("created_at", { ascending: false }).limit(HISTORY_SIZE);
  if (error) throw error;
  return withAuthors(supabase, data);
}

export async function getAnalysis({ supabase, client }: Session, id: string): Promise<StoredAnalysis | null> {
  const { data, error } = await supabase.from("campaign_analyses").select("*").eq("client_id", client.clientId).eq("id", id).maybeSingle();
  if (error) throw error;
  return data ? (await withAuthors(supabase, [data]))[0] : null;
}

type Row = { id: string; ad_account_id: string | null; account_name: string; since: string; until: string; created_at: string; created_by: string | null; payload: Json };
async function withAuthors(supabase: Session["supabase"], rows: Row[]): Promise<StoredAnalysis[]> {
  const ids = [...new Set(rows.flatMap((r) => (r.created_by ? [r.created_by] : [])))];
  const { data, error } = ids.length ? await supabase.from("profiles").select("user_id, full_name").in("user_id", ids) : { data: [], error: null };
  if (error) throw error;
  const names = new Map(data.map((p) => [p.user_id, p.full_name]));
  return rows.map(({ payload, created_by, ...r }) => ({ ...r, author: (created_by && names.get(created_by)) || "Equipe", result: payload as unknown as AnalysisResult }));
}
