"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { assertAgency, UnauthorizedError, type MemberSession } from "@/lib/auth";
import { actionError } from "@/modules/core/errors";
import type { Json } from "@/types/database";
import { getMetaConfig, writesEnabled } from "./config";
import { loadCredentials, markExpired } from "./data";
import { MetaError } from "./graph";
import { META_ERROR_TEXT } from "./messages";
import { authorizationUrl, createState, listAdAccounts, revokeAuthorization, STATE_COOKIE, STATE_COOKIE_OPTIONS } from "./oauth";

const id = z.uuid();
const refresh = () => revalidatePath("/", "layout");

async function assertConnector(): Promise<MemberSession> {
  const session = await assertAgency();
  if (!session.access.some((c) => c.permissions.includes("ads.connect"))) throw new UnauthorizedError();
  return session;
}

/** Devolve o endereço do login da Meta. O navegador vai até lá. */
export async function startMetaConnection(write = false): Promise<ActionResult<{ url: string }>> {
  try {
    const { user } = await assertConnector();
    const config = getMetaConfig();
    if (!config) return { ok: false, error: "A integração com a Meta ainda não foi configurada" };
    if (write === true && !writesEnabled()) return { ok: false, error: "Ative META_WRITE_ENABLED na hospedagem antes de pedir a permissão de edição" };
    const { state, cookie } = createState(user.id, write === true);
    (await cookies()).set(STATE_COOKIE, cookie, STATE_COOKIE_OPTIONS);
    return { ok: true, data: { url: authorizationUrl(config, state) } };
  } catch (error) {
    return actionError(error, "Erro ao iniciar a conexão com a Meta");
  }
}

export async function assignAdAccount(accountId: string, clientId: string | null): Promise<ActionResult> {
  if (!id.safeParse(accountId).success || (clientId !== null && !id.safeParse(clientId).success)) return { ok: false, error: "ID inválido" };
  try {
    const { supabase } = await assertConnector();
    const { error, count } = await supabase.from("ad_accounts").update({ client_id: clientId }, { count: "exact" }).eq("id", accountId);
    if (error) throw error;
    if (!count) return { ok: false, error: "Conta de anúncios não encontrada" };
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "Erro ao atribuir a conta");
  }
}

export async function refreshAdAccounts(connectionId: string): Promise<ActionResult<{ total: number }>> {
  if (!id.safeParse(connectionId).success) return { ok: false, error: "ID inválido" };
  try {
    const { supabase } = await assertConnector();
    const accounts = await listAdAccounts(await loadCredentials(connectionId));
    const { data, error } = await supabase.rpc("sync_ad_accounts", { p_connection: connectionId, p_accounts: accounts as unknown as Json });
    if (error) throw error;
    refresh();
    return { ok: true, data: { total: data } };
  } catch (error) {
    if (error instanceof MetaError) {
      if (error.kind === "expired" && error.code !== null) await markExpired(connectionId);
      refresh();
      return { ok: false, error: META_ERROR_TEXT[error.kind] };
    }
    return actionError(error, "Erro ao atualizar as contas");
  }
}

/** Apaga token, contas e cache daqui e tenta retirar a autorização também na Meta. */
export async function disconnectMeta(connectionId: string): Promise<ActionResult<{ revoked: boolean }>> {
  if (!id.safeParse(connectionId).success) return { ok: false, error: "ID inválido" };
  try {
    const { supabase } = await assertConnector();
    // Token vencido ou Meta fora do ar não podem impedir a exclusão daqui.
    const revoked = await loadCredentials(connectionId).then(revokeAuthorization).then(() => true, () => false);
    const { error } = await supabase.rpc("delete_meta_connection", { p_connection: connectionId });
    if (error) throw error;
    refresh();
    return { ok: true, data: { revoked } };
  } catch (error) {
    return actionError(error, "Erro ao desconectar");
  }
}
