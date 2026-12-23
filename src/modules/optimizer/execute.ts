import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { writesEnabled } from "@/modules/ads/config";
import { loadCredentials } from "@/modules/ads/data";
import { graphGet, graphList, MetaError, type Credentials } from "@/modules/ads/graph";
import { currencyUnit, moneyFormatter } from "@/modules/ads/model";
import type { Database, Json } from "@/types/database";
import { sameChange, type Change } from "./model";
import { writeChange } from "./write";

type Action = Database["public"]["Tables"]["optimizer_actions"]["Row"];
export type Outcome = { status: "executed" | "failed" | "uncertain"; error: string | null };
const WRITE_ERRORS: Record<MetaError["kind"], string> = {
  expired: "A autorização da Meta venceu.", permission: "A Meta não permitiu alterar este item.", rate_limit: "A Meta limitou as alterações por enquanto.",
  unavailable: "A Meta não respondeu.", invalid: "A Meta recusou a alteração.",
};
/** Erro previsto: nada foi enviado à Meta. */
class Refused extends Error {}

async function load(actionId: string) {
  const admin = createAdminClient();
  const { data: action, error } = await admin.from("optimizer_actions").select("*").eq("id", actionId).single();
  if (error) throw error;
  const { data: account, error: accountError } = await admin.from("ad_accounts").select("*").eq("id", action.ad_account_id ?? "").eq("client_id", action.client_id).maybeSingle();
  if (accountError) throw accountError;
  return { admin, action, account };
}
type Loaded = Awaited<ReturnType<typeof load>>;

async function readState(credentials: Credentials, action: Action, metaAccountId: string): Promise<{ state: Change; adsetId?: string; campaignId?: string }> {
  const budget = "daily_budget" in (action.before as Change);
  const parent = action.level === "ad" ? ",adset_id,campaign_id" : action.level === "adset" ? ",campaign_id" : "";
  const found = await graphGet<{ account_id?: string; status?: string; daily_budget?: string; adset_id?: string; campaign_id?: string }>(credentials, action.object_id, {
    fields: `id,account_id,status${budget ? ",daily_budget" : ""}${parent}`,
  });
  if (found.account_id !== metaAccountId) throw new Refused("O item não pertence à conta deste cliente.");
  if (action.level !== "campaign" && found.campaign_id !== action.campaign_id) throw new Refused("O item não pertence mais a esta campanha.");
  // Situação fora de ativo/pausado (arquivado, excluído) nunca coincide com o esperado.
  const state = budget ? { daily_budget: Number(found.daily_budget ?? 0) } : { status: found.status as "ACTIVE" };
  return { state, adsetId: found.adset_id, campaignId: found.campaign_id };
}

/** Pausar o último ativo pararia o conjunto ou a campanha inteira. */
async function assertNotLast(credentials: Credentials, action: Action, adsetId?: string) {
  const path = action.level === "ad" ? `${adsetId}/ads` : `${action.campaign_id}/adsets`;
  const { items } = await graphList(credentials, path, { fields: "id,effective_status" });
  const others = (items as { id: string; effective_status?: string }[]).filter((i) => i.id !== action.object_id && i.effective_status === "ACTIVE");
  if (others.length === 0) throw new Refused("É o único ativo: pausá-lo pararia toda a entrega. Decida direto na Meta.");
}

async function assertAccountCeiling({ admin, action }: Loaded, credentials: Credentials, metaAccountId: string) {
  const { data, error } = await admin.from("optimizer_settings").select("max_account_daily").eq("client_id", action.client_id).single();
  if (error) throw error;
  if (data.max_account_daily === null) return;
  const lists = await Promise.all(["campaigns", "adsets"].map((edge) => graphList(credentials, `act_${metaAccountId}/${edge}`, { fields: "id,effective_status,daily_budget" })));
  if (lists.some((l) => l.truncated)) throw new Refused("Não foi possível somar os orçamentos da conta.");
  const sum = lists.flatMap((l) => l.items as { effective_status?: string; daily_budget?: string }[]).reduce((t, i) => t + (i.effective_status === "ACTIVE" ? Number(i.daily_budget ?? 0) : 0), 0);
  const [before, after] = [action.before, action.after].map((c) => (c as { daily_budget: number }).daily_budget);
  if (sum + after - before > data.max_account_daily) {
    const money = (v: number) => moneyFormatter(action.currency)(v / currencyUnit(action.currency));
    throw new Refused(`A conta passaria do limite diário de ${money(data.max_account_daily)} (hoje soma ${money(sum)}).`);
  }
}

async function finish({ admin, action }: Loaded, outcome: Outcome, observed: Change | null, result: Change | null): Promise<Outcome> {
  const { error } = await admin.rpc("optimizer_finish", {
    p_action: action.id, p_status: outcome.status, ...(observed ? { p_observed: observed as Json } : {}), ...(result ? { p_result: result as Json } : {}), ...(outcome.error ? { p_error: outcome.error } : {}),
  });
  if (error) throw error;
  if (action.ad_account_id) {
    // As telas de campanha não podem mostrar o valor antigo.
    const { error: cacheError } = await admin.from("meta_cache").delete().eq("ad_account_id", action.ad_account_id);
    if (cacheError) console.error("[otimização] cache", cacheError.code);
  }
  return outcome;
}

/** Executa uma ação que o banco já liberou (situação "executing"). */
export async function executeAction(actionId: string): Promise<Outcome> {
  const loaded = await load(actionId);
  const { admin, action, account } = loaded;
  if (action.status !== "executing") throw new Error("a ação não foi liberada");
  const before = action.before as Change;
  const after = action.after as Change;
  let observed: Change | null = null;
  let credentials: Credentials;
  try {
    if (!writesEnabled()) throw new Refused("A execução está desligada na hospedagem.");
    if (!account) throw new Refused("A conta de anúncios não está mais ligada a este cliente.");
    credentials = await loadCredentials(account.connection_id);
    const current = await readState(credentials, action, account.meta_account_id);
    observed = current.state;
    if (!sameChange(observed, before)) throw new Refused("O valor mudou na Meta depois da proposta. Avalie de novo.");
    if (action.kind === "pause_ad" || action.kind === "pause_adset") await assertNotLast(credentials, action, current.adsetId);
    if (action.kind === "increase_budget") await assertAccountCeiling(loaded, credentials, account.meta_account_id);
    const { data: allowed, error } = await admin.rpc("optimizer_still_allowed", { p_action: action.id });
    if (error) throw error;
    if (!allowed) throw new Refused("A parada de emergência foi acionada antes do envio.");
  } catch (e) {
    // Nada foi enviado ainda: é sempre seguro encerrar como não executada.
    const text = e instanceof Refused ? e.message : e instanceof MetaError ? WRITE_ERRORS[e.kind] : "Erro interno antes do envio.";
    if (!(e instanceof Refused)) console.error("[otimização] antes do envio:", e instanceof Error ? e.message : "desconhecido");
    return finish(loaded, { status: "failed", error: text }, observed, null);
  }

  let writeError: MetaError | null = null;
  try {
    await writeChange(credentials, action.object_id, after);
  } catch (e) {
    writeError = e instanceof MetaError ? e : new MetaError("unavailable");
    console.error("[otimização] envio:", writeError.message);
  }
  const result = await readState(credentials, action, account!.meta_account_id).then((r) => r.state, () => null);
  if (result && sameChange(result, after)) return finish(loaded, { status: "executed", error: null }, observed, result);
  // Recusa explícita e valor intacto: não aconteceu. Sem resposta, ainda pode acontecer.
  if (result && writeError && writeError.kind !== "unavailable" && sameChange(result, before)) return finish(loaded, { status: "failed", error: WRITE_ERRORS[writeError.kind] }, observed, result);
  return finish(loaded, { status: "uncertain", error: "A Meta não confirmou a alteração. Use Conferir em alguns minutos." }, observed, result);
}

/** Uma execução dura no máximo um minuto: antes disso ela ainda pode estar em andamento. */
const STUCK_MS = 2 * 60_000;

/** Só lê a Meta para descobrir como terminou uma ação sem confirmação. */
export async function verifyAction(actionId: string, now = Date.now()): Promise<Outcome> {
  const loaded = await load(actionId);
  const { action, account } = loaded;
  const since = new Date(action.finished_at ?? action.decided_at ?? now).getTime();
  if (action.status !== "uncertain" && action.status !== "executing") throw new Error("a ação já terminou");
  if (now - since < STUCK_MS) return { status: "uncertain", error: "Aguarde dois minutos e confira de novo." };
  if (!account) return finish(loaded, { status: "failed", error: "A conta foi desligada deste cliente. Confira direto na Meta." }, null, null);
  const { state } = await readState(await loadCredentials(account.connection_id), action, account.meta_account_id);
  return sameChange(state, action.after as Change)
    ? finish(loaded, { status: "executed", error: null }, null, state)
    : finish(loaded, { status: "failed", error: sameChange(state, action.before as Change) ? "A Meta não aplicou a alteração." : "O valor na Meta é diferente do proposto." }, null, state);
}
