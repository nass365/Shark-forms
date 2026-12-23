"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { assertAgency } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { clientIp } from "@/lib/public-api";
import { actionError } from "@/modules/core/errors";
import { placesConfig } from "./config";
import { UFS } from "./model";
import { bookingUrl, prospectFromToken, research, sendFirst } from "./run";
import { sendMessage } from "./send";

const id = z.uuid();
const INVALID = { ok: false, error: "Dados inválidos" } as const;
const refresh = () => revalidatePath("/", "layout");
const int = (min: number, max: number) => z.coerce.number({ error: "Informe um número" }).int("Use um número inteiro").min(min, `Mínimo: ${min}`).max(max, `Máximo: ${max}`);

const settingsSchema = z.object({
  enabled: z.boolean(), daily_target: int(1, 100), searches_per_day: int(1, 100), min_score: int(30, 90), contacts_per_day: int(1, 100), ufs: z.array(z.enum(UFS as [string, ...string[]])),
  sender_name: z.string().trim().min(2, "Informe o nome").max(80), offer: z.string().trim().min(5, "Descreva o serviço").max(200), privacy_email: z.union([z.email("E-mail inválido"), z.literal("").transform(() => null)]),
  meeting_owner: z.union([z.uuid(), z.literal("none").transform(() => null)]), meeting_minutes: z.coerce.number().pipe(z.union([z.literal(15), z.literal(30), z.literal(45), z.literal(60)])), meeting_from: int(7, 20), meeting_to: int(8, 21),
}).refine((s) => s.meeting_to > s.meeting_from, { path: ["meeting_to"], message: "O fim precisa ser depois do início" });

export async function saveSettings(raw: unknown): Promise<ActionResult> {
  try {
    const { supabase } = await assertAgency();
    const parsed = settingsSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, error: "Confira os campos destacados", fieldErrors: z.flattenError(parsed.error).fieldErrors };
    const { error } = await supabase.rpc("save_prospecting_settings", { p: parsed.data });
    if (error) throw error;
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "Erro ao salvar as regras");
  }
}

export async function setStopped(stopped: boolean): Promise<ActionResult> {
  if (typeof stopped !== "boolean") return INVALID;
  try {
    const { error } = await (await assertAgency()).supabase.rpc("prospecting_set_stopped", { p_stopped: stopped });
    if (error) throw error;
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "Erro ao mudar a parada de emergência");
  }
}

export async function researchNow(): Promise<ActionResult<string>> {
  try {
    await assertAgency();
    if (!placesConfig()) return { ok: false, error: "Falta a chave do Google na hospedagem (GOOGLE_PLACES_API_KEY)" };
    const r = await research();
    if (r.searches === 0) return { ok: false, error: "Nada a pesquisar: a prospecção está desligada, a meta foi batida ou o limite do dia acabou" };
    return { ok: true, data: `${r.found} novas no Google, ${r.qualified} qualificadas` };
  } catch (error) {
    return actionError(error, "Erro na pesquisa");
  } finally {
    refresh();
  }
}

const callSchema = z.object({ outcome: z.enum(["no_answer", "whatsapp", "email", "later", "not_interested", "opt_out"]), who: z.string().trim().max(120).default(""), contact: z.string().trim().max(200).default(""), note: z.string().trim().max(500).default("") });

/** Registra a ligação. Se houve autorização, a primeira mensagem sai em seguida. */
export async function recordCall(prospectId: string, raw: unknown): Promise<ActionResult<string>> {
  const parsed = callSchema.safeParse(raw);
  if (!id.safeParse(prospectId).success || !parsed.success) return INVALID;
  const { outcome, who, contact, note } = parsed.data;
  if (outcome === "email" && contact && !z.email().safeParse(contact).success) return { ok: false, error: "E-mail inválido" };
  try {
    const { supabase } = await assertAgency();
    const { error } = await supabase.rpc("prospect_record_call", { p_id: prospectId, p_outcome: outcome, p_note: note, p_who: who, ...(outcome === "email" ? { p_email: contact } : outcome === "whatsapp" ? { p_phone: contact } : {}) });
    if (error) throw error;
    if (outcome !== "whatsapp" && outcome !== "email") return { ok: true, data: "Ligação registrada" };
    const sent = await sendFirst(prospectId, outcome);
    return { ok: true, data: sent.status === "sent" ? "Autorização registrada e primeira mensagem enviada" : `Autorização registrada. A mensagem ainda não saiu: ${sent.error}` };
  } catch (error) {
    return actionError(error, "Erro ao registrar a ligação");
  } finally {
    refresh();
  }
}

export async function sendHuman(prospectId: string, channel: "whatsapp" | "email", body: string): Promise<ActionResult> {
  const text = z.string().trim().min(1).max(3000).safeParse(body);
  if (!id.safeParse(prospectId).success || !["whatsapp", "email"].includes(channel) || !text.success) return INVALID;
  try {
    const { supabase, user } = await assertAgency();
    const { data: prospect, error } = await supabase.from("prospects").select("*").eq("id", prospectId).maybeSingle();
    if (error) throw error;
    if (!prospect) return { ok: false, error: "Clínica não encontrada" };
    // Quando uma pessoa escreve, o agente para.
    if (["talking", "meeting", "qualified"].includes(prospect.status)) {
      const { error: assignError } = await supabase.rpc("prospect_assign", { p_id: prospectId, p_human: true });
      if (assignError) throw assignError;
    }
    const sent = await sendMessage(prospect, channel, "human", text.data, { author: user.id });
    return sent.status === "sent" ? { ok: true, data: undefined } : { ok: false, error: sent.error ?? "Mensagem não enviada" };
  } catch (error) {
    return actionError(error, "Erro ao enviar");
  } finally {
    refresh();
  }
}

export async function changeProspect(prospectId: string, change: "take" | "give" | "opt_out" | "erase"): Promise<ActionResult> {
  if (!id.safeParse(prospectId).success || !["take", "give", "opt_out", "erase"].includes(change)) return INVALID;
  try {
    const { supabase } = await assertAgency();
    const { error } = await (change === "opt_out" ? supabase.rpc("prospect_opt_out", { p_id: prospectId }) : change === "erase" ? supabase.rpc("prospect_erase", { p_id: prospectId }) : supabase.rpc("prospect_assign", { p_id: prospectId, p_human: change === "take" }));
    if (error) throw error;
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "Erro ao atualizar a clínica");
  }
}

export async function getBookingLink(prospectId: string): Promise<ActionResult<string>> {
  if (!id.safeParse(prospectId).success) return INVALID;
  try {
    await assertAgency();
    return { ok: true, data: bookingUrl(prospectId) };
  } catch (error) {
    return actionError(error, "Erro ao gerar o link");
  }
}

/** Pública: a clínica escolhe o horário. O link assinado é a única credencial. */
export async function bookSlot(token: string, at: number): Promise<ActionResult> {
  const prospectId = typeof token === "string" && token.length < 100 ? prospectFromToken(token) : null;
  if (!prospectId || !Number.isSafeInteger(at) || at < 0 || at > 8.64e15) return INVALID;
  const ip = clientIp(new Request("http://localhost", { headers: await headers() }));
  if (!(await rateLimit("agendar", ip, 10, 3_600_000))) return { ok: false, error: "Muitas tentativas. Tente de novo mais tarde." };
  const { error } = await createAdminClient().rpc("prospect_book", { p_id: prospectId, p_starts_at: new Date(at).toISOString() });
  return error ? actionError(error, "Não foi possível marcar. Tente de novo.") : { ok: true, data: undefined };
}
