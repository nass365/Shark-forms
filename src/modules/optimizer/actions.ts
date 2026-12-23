"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { assertAgency, assertPermission } from "@/lib/auth";
import { writesEnabled } from "@/modules/ads/config";
import { getAdsView, listClientAdAccounts } from "@/modules/ads/data";
import { MetaError } from "@/modules/ads/graph";
import { META_ERROR_TEXT } from "@/modules/ads/messages";
import { actionError } from "@/modules/core/errors";
import { evaluateAccount } from "./evaluate";
import { executeAction, verifyAction, type Outcome } from "./execute";
import { ruleSchema, settingsSchema } from "./validation";

const id = z.uuid();
const refresh = () => revalidatePath("/", "layout");
const INVALID = { ok: false, error: "Dados inválidos" } as const;
const fail = (error: unknown, fallback: string) => (error instanceof MetaError ? ({ ok: false, error: META_ERROR_TEXT[error.kind] } as const) : actionError(error, fallback));

/** Só lê a Meta e grava propostas. */
export async function evaluateNow(clientId: string, accountId: string): Promise<ActionResult> {
  if (!id.safeParse(clientId).success || !id.safeParse(accountId).success) return INVALID;
  try {
    const session = await assertPermission(clientId, "ads.analyze");
    const account = (await listClientAdAccounts(session)).find((a) => a.id === accountId);
    if (!account) return { ok: false, error: "Conta de anúncios não encontrada" };
    await evaluateAccount(account, "manual", session.user.id);
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error, "Erro ao avaliar as campanhas");
  } finally {
    refresh();
  }
}

export async function decideAction(clientId: string, actionId: string, approve: boolean, note = ""): Promise<ActionResult<Outcome | null>> {
  if (!id.safeParse(clientId).success || !id.safeParse(actionId).success || typeof approve !== "boolean" || typeof note !== "string") return INVALID;
  try {
    const { supabase } = await assertPermission(clientId, "ads.approve");
    const { data: action, error: readError } = await supabase.from("optimizer_actions").select("before").eq("id", actionId).eq("client_id", clientId).maybeSingle();
    if (readError) throw readError;
    if (!action) return { ok: false, error: "Proposta não encontrada" };
    if (approve && action.before && !writesEnabled()) return { ok: false, error: "A execução está desligada na hospedagem. Nada foi alterado." };
    const { data: status, error } = await supabase.rpc("optimizer_decide", { p_action: actionId, p_approve: approve, p_note: note });
    if (error) throw error;
    return { ok: true, data: status === "executing" ? await executeAction(actionId) : null };
  } catch (error) {
    return fail(error, "Erro ao registrar a decisão");
  } finally {
    refresh();
  }
}

export async function undoAction(clientId: string, actionId: string): Promise<ActionResult<Outcome>> {
  if (!id.safeParse(clientId).success || !id.safeParse(actionId).success) return INVALID;
  try {
    const { supabase } = await assertPermission(clientId, "ads.approve");
    if (!writesEnabled()) return { ok: false, error: "A execução está desligada na hospedagem. Nada foi alterado." };
    const { data, error } = await supabase.rpc("optimizer_undo", { p_action: actionId });
    if (error) throw error;
    return { ok: true, data: await executeAction(data) };
  } catch (error) {
    return fail(error, "Erro ao desfazer");
  } finally {
    refresh();
  }
}

export async function checkAction(clientId: string, actionId: string): Promise<ActionResult<Outcome>> {
  if (!id.safeParse(clientId).success || !id.safeParse(actionId).success) return INVALID;
  try {
    const { supabase } = await assertPermission(clientId, "ads.approve");
    const { data, error } = await supabase.from("optimizer_actions").select("id").eq("id", actionId).eq("client_id", clientId).maybeSingle();
    if (error) throw error;
    if (!data) return { ok: false, error: "Ação não encontrada" };
    return { ok: true, data: await verifyAction(actionId) };
  } catch (error) {
    return fail(error, "Erro ao conferir");
  } finally {
    refresh();
  }
}

/** clientId null: todos os clientes. */
export async function setStopped(clientId: string | null, stopped: boolean): Promise<ActionResult> {
  if (clientId !== null && !id.safeParse(clientId).success) return INVALID;
  try {
    const { supabase } = clientId === null ? await assertAgency() : await assertPermission(clientId, stopped ? "ads.approve" : "ads.rules");
    const args = clientId === null ? {} : { p_client: clientId };
    const { error } = await (stopped ? supabase.rpc("optimizer_stop", args) : supabase.rpc("optimizer_resume", args));
    if (error) throw error;
    revalidatePath("/", "layout");
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, stopped ? "Erro ao parar. Pause direto na Meta se for urgente." : "Erro ao religar");
  }
}

export async function saveSettings(clientId: string, raw: unknown): Promise<ActionResult> {
  if (!id.safeParse(clientId).success) return INVALID;
  try {
    const session = await assertPermission(clientId, "ads.rules");
    const parsed = settingsSchema((await listClientAdAccounts(session))[0]?.currency ?? "BRL").safeParse(raw);
    if (!parsed.success) return { ok: false, error: "Confira os campos destacados", fieldErrors: z.flattenError(parsed.error).fieldErrors };
    const { error } = await session.supabase.rpc("save_optimizer_settings", { p_client: clientId, p: parsed.data });
    if (error) throw error;
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "Erro ao salvar as regras");
  }
}

export async function saveCampaignRule(clientId: string, accountId: string, raw: unknown): Promise<ActionResult> {
  if (!id.safeParse(clientId).success) return INVALID;
  try {
    const session = await assertPermission(clientId, "ads.rules");
    const account = (await listClientAdAccounts(session)).find((a) => a.id === accountId);
    if (!account) return { ok: false, error: "Conta de anúncios não encontrada" };
    const parsed = ruleSchema(account.currency).safeParse(raw);
    if (!parsed.success) return { ok: false, error: z.flattenError(parsed.error).fieldErrors.max_daily?.[0] ?? "Valor inválido" };
    const campaign = (await getAdsView(account, { period: "30d" })).rows.find((r) => r.id === parsed.data.campaign_id);
    if (!campaign) return { ok: false, error: "Campanha não encontrada nesta conta" };
    const r = parsed.data;
    const { error } = await session.supabase.rpc("save_optimizer_rule", {
      p_client: clientId, p_campaign: r.campaign_id, p_name: campaign.name, p_blocked: r.blocked, p_autonomy: r.autonomy, p_min: r.min_daily, p_max: r.max_daily,
    });
    if (error) throw error;
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error, "Erro ao salvar a regra da campanha");
  }
}
