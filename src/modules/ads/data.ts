import "server-only";
import type { ClientSession } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database, Json } from "@/types/database";
import { getMetaConfig } from "./config";
import { dateRange, todayIn, type AdsFilters } from "./filters";
import { graphGet, graphList, MetaError, type Credentials } from "./graph";
import { buildRows, INSIGHT_FIELDS, isMetaId, NO_DELIVERY, OBJECT_FIELDS, parseInsights, type AdRow, type Level, type Metrics } from "./model";
import { openToken } from "./vault";

export type AdAccount = Database["public"]["Tables"]["ad_accounts"]["Row"];
type Session = Pick<ClientSession, "supabase" | "client">;

/** Contas atribuídas ao cliente da sessão. O RLS repete a regra. */
export async function listClientAdAccounts({ supabase, client }: Session): Promise<AdAccount[]> {
  const { data, error } = await supabase.from("ad_accounts").select("*").eq("client_id", client.clientId).order("name");
  if (error) throw error;
  return data;
}

/** Lê o token com a chave do servidor. Quem chama já conferiu o acesso. */
export async function loadCredentials(connectionId: string): Promise<Credentials> {
  const config = getMetaConfig();
  if (!config) throw new MetaError("expired");
  const admin = createAdminClient();
  const [connection, secret] = await Promise.all([
    admin.from("meta_connections").select("meta_user_id, status").eq("id", connectionId).single(),
    admin.from("meta_connection_tokens").select("ciphertext").eq("connection_id", connectionId).single(),
  ]);
  if (connection.error) throw connection.error;
  if (secret.error) throw secret.error;
  if (connection.data.status !== "active") throw new MetaError("expired");
  try {
    return { graphUrl: config.graphUrl, appSecret: config.appSecret, token: openToken(secret.data.ciphertext, config.tokenKey, connection.data.meta_user_id) };
  } catch {
    // Chave trocada: o token guardado não serve mais. Reconectar resolve.
    console.error("[ads] token não pôde ser aberto: META_TOKEN_ENCRYPTION_KEY mudou?");
    throw new MetaError("expired");
  }
}

export async function markExpired(connectionId: string) {
  const { error } = await createAdminClient().from("meta_connections").update({ status: "expired" }).eq("id", connectionId);
  if (error) console.error("[ads] falha ao marcar conexão vencida", error.code);
}

type Parent = { id: string; name: string };
type Snapshot = { campaign: Parent | null; adset: Parent | null; level: Level; rows: AdRow[]; totals: Metrics; truncated: boolean };
export type AdsView = Snapshot & { since: string; until: string; fetchedAt: string; stale: MetaError["kind"] | null };

/** A Meta atualiza as métricas a cada 15 minutos: consultar antes disso só gasta o limite. */
const FRESH_MS = 15 * 60_000;
const KEEP_MS = 24 * 60 * 60_000;

/**
 * Campanhas, conjuntos ou anúncios de uma conta, com métricas. `account` precisa
 * vir de listClientAdAccounts: é o que garante que ela é do cliente.
 */
export async function getAdsView(account: AdAccount, filters: AdsFilters, now = new Date(), freshMs = FRESH_MS): Promise<AdsView> {
  const range = dateRange(filters, todayIn(account.timezone, now));
  const target = filters.adsetId ? `adset:${filters.adsetId}` : filters.campaignId ? `campaign:${filters.campaignId}` : "account";
  const key = `v1:${target}:${range.since}:${range.until}`;
  const admin = createAdminClient();

  const { data: cached, error } = await admin.from("meta_cache").select("payload, fetched_at").eq("ad_account_id", account.id).eq("key", key).maybeSingle();
  if (error) throw error;
  const age = cached ? now.getTime() - new Date(cached.fetched_at).getTime() : Infinity;
  const fromCache = (stale: AdsView["stale"]): AdsView => ({ ...(cached!.payload as unknown as Snapshot), ...range, fetchedAt: cached!.fetched_at, stale });
  if (age < freshMs) return fromCache(null);

  try {
    const snapshot = await fetchSnapshot(await loadCredentials(account.connection_id), account, filters, range);
    const fetchedAt = now.toISOString();
    const expired = new Date(now.getTime() - KEEP_MS).toISOString();
    const [saved, cleaned] = await Promise.all([
      admin.from("meta_cache").upsert({ ad_account_id: account.id, key, payload: snapshot as unknown as Json, fetched_at: fetchedAt }, { onConflict: "ad_account_id,key" }),
      admin.from("meta_cache").delete().eq("ad_account_id", account.id).lt("fetched_at", expired),
    ]);
    // Sem cache a tela funciona do mesmo jeito.
    for (const r of [saved, cleaned]) if (r.error) console.error("[ads] cache", r.error.code);
    return { ...snapshot, ...range, fetchedAt, stale: null };
  } catch (e) {
    if (!(e instanceof MetaError)) throw e;
    console.error("[ads]", e.message);
    if (e.kind === "expired" && e.code !== null) await markExpired(account.connection_id);
    // Instabilidade ou limite: mostra o último dado, com aviso. Acesso retirado: não mostra nada.
    if (cached && age < KEEP_MS && (e.kind === "rate_limit" || e.kind === "unavailable")) return fromCache(e.kind);
    throw e;
  }
}

async function fetchSnapshot(credentials: Credentials, account: AdAccount, filters: AdsFilters, range: { since: string; until: string }): Promise<Snapshot> {
  let campaign: Parent | null = null;
  let adset: Parent | null = null;
  let level: Level = "campaign";
  let node = `act_${account.meta_account_id}`;

  if (filters.adsetId) {
    const found = await getOwned(credentials, account, filters.adsetId, "id,name,account_id,campaign{id,name}");
    const parent = found.campaign as { id?: unknown; name?: string } | undefined;
    if (!isMetaId(parent?.id)) throw new MetaError("invalid");
    campaign = { id: parent.id, name: parent.name ?? "(sem nome)" };
    adset = { id: filters.adsetId, name: found.name ?? "(sem nome)" };
    level = "ad";
    node = filters.adsetId;
  } else if (filters.campaignId) {
    const found = await getOwned(credentials, account, filters.campaignId, "id,name,account_id");
    campaign = { id: filters.campaignId, name: found.name ?? "(sem nome)" };
    level = "adset";
    node = filters.campaignId;
  }

  // O total vem pronto da Meta: alcance e frequência não podem ser somados entre linhas.
  const [objects, insights, totals] = await Promise.all([
    graphList(credentials, `${node}/${level}s`, { fields: OBJECT_FIELDS[level] }),
    graphList(credentials, `${node}/insights`, { level, fields: `${level}_id,${INSIGHT_FIELDS}`, time_range: range }),
    graphGet<{ data?: unknown[] }>(credentials, `${node}/insights`, { fields: INSIGHT_FIELDS, time_range: range }),
  ]);
  return {
    campaign, adset, level,
    rows: buildRows(level, objects.items, parseInsights(insights.items), account.currency),
    totals: parseInsights(totals.data ?? [])[0]?.metrics ?? NO_DELIVERY,
    truncated: objects.truncated || insights.truncated,
  };
}

/**
 * O ID vem da URL e o token enxerga contas de vários clientes. Sem esta
 * conferência, trocar o número na barra de endereço mostraria a campanha de outro.
 */
async function getOwned(credentials: Credentials, account: AdAccount, id: string, fields: string) {
  const found = await graphGet<{ name?: string; account_id?: string; campaign?: unknown }>(credentials, id, { fields });
  if (found.account_id !== account.meta_account_id) throw new MetaError("invalid");
  return found;
}
