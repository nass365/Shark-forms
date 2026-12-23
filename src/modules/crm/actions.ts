"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertPermission } from "@/lib/auth";
import type { ActionResult } from "@/lib/action-result";
import { slugFromTitle, withSuffix } from "@/lib/slug";
import { actionError } from "@/modules/core/errors";
import {
  activitySchema,
  appointmentSchema,
  appointmentStatusSchema,
  leadSchema,
  moveSchema,
  proposalSchema,
  proposalStatusSchema,
  stageNameSchema,
} from "./validation";

/** Toda ação recebe o cliente da tela: a permissão é conferida nele e o RLS confere de novo. */

const refresh = () => revalidatePath("/", "layout");
const validId = (...ids: string[]) => ids.every((v) => z.uuid().safeParse(v).success);
const NOT_FOUND = { ok: false, error: "Registro não encontrado. Atualize a página." } as const;
const BAD_ID = { ok: false, error: "ID inválido" } as const;
const DUPLICATE_PHONE = { "23505": "Já existe um cadastro com este telefone neste cliente" };
const invalid = (error: z.ZodError) =>
  ({
    ok: false,
    error: error.issues[0]?.message ?? "Confira os campos",
    fieldErrors: z.flattenError(error).fieldErrors as Record<string, string[]>,
  }) as const;

export async function createLead(clientId: string, input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = leadSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  try {
    const { supabase } = await assertPermission(clientId, "leads.write");
    const source = parsed.data.source === "form" ? "manual" : parsed.data.source;
    const { data, error } = await supabase.from("crm_leads").insert({ client_id: clientId, ...parsed.data, source }).select("id").single();
    if (error) throw error;
    refresh();
    return { ok: true, data };
  } catch (error) {
    return actionError(error, "Erro ao cadastrar", DUPLICATE_PHONE);
  }
}

export async function updateLead(clientId: string, leadId: string, input: unknown): Promise<ActionResult> {
  if (!validId(leadId)) return BAD_ID;
  const parsed = leadSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  try {
    const { supabase } = await assertPermission(clientId, "leads.write");
    const { error, count } = await supabase
      .from("crm_leads")
      .update(parsed.data, { count: "exact" })
      .eq("client_id", clientId)
      .eq("id", leadId);
    if (error) throw error;
    if (!count) return NOT_FOUND;
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "Erro ao salvar", DUPLICATE_PHONE);
  }
}

export async function moveLead(clientId: string, leadId: string, input: unknown): Promise<ActionResult> {
  if (!validId(leadId)) return BAD_ID;
  const parsed = moveSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  try {
    const { supabase } = await assertPermission(clientId, "leads.write");
    const { error, count } = await supabase
      .from("crm_leads")
      .update({ stage_id: parsed.data.stageId, ...(parsed.data.lostReason ? { lost_reason: parsed.data.lostReason } : {}) }, { count: "exact" })
      .eq("client_id", clientId)
      .eq("id", leadId);
    if (error) throw error;
    if (!count) return NOT_FOUND;
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "Erro ao mover", { "23503": "Esta etapa não existe mais. Atualize a página." });
  }
}

/** Exclusão definitiva, com histórico e agendamentos (atende pedidos da LGPD). */
export async function deleteLead(clientId: string, leadId: string): Promise<ActionResult> {
  if (!validId(leadId)) return BAD_ID;
  try {
    const { supabase } = await assertPermission(clientId, "leads.delete");
    const { error, count } = await supabase.from("crm_leads").delete({ count: "exact" }).eq("client_id", clientId).eq("id", leadId);
    if (error) throw error;
    if (!count) return NOT_FOUND;
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "Erro ao excluir");
  }
}

export async function addActivity(clientId: string, leadId: string, input: unknown): Promise<ActionResult> {
  if (!validId(leadId)) return BAD_ID;
  const parsed = activitySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  try {
    const { supabase } = await assertPermission(clientId, "leads.write");
    const { error } = await supabase.from("crm_activities").insert({ client_id: clientId, lead_id: leadId, ...parsed.data });
    if (error) throw error;
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "Erro ao registrar");
  }
}

export async function createAppointment(clientId: string, leadId: string, input: unknown): Promise<ActionResult> {
  if (!validId(leadId)) return BAD_ID;
  const parsed = appointmentSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  try {
    const { supabase } = await assertPermission(clientId, "leads.write");
    const { error } = await supabase.from("crm_appointments").insert({ client_id: clientId, lead_id: leadId, ...parsed.data });
    if (error) throw error;
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "Erro ao agendar");
  }
}

export async function setAppointmentStatus(clientId: string, appointmentId: string, status: unknown): Promise<ActionResult> {
  const parsed = appointmentStatusSchema.safeParse(status);
  if (!validId(appointmentId) || !parsed.success) return BAD_ID;
  try {
    const { supabase } = await assertPermission(clientId, "leads.write");
    const { error, count } = await supabase
      .from("crm_appointments")
      .update({ status: parsed.data }, { count: "exact" })
      .eq("client_id", clientId)
      .eq("id", appointmentId);
    if (error) throw error;
    if (!count) return NOT_FOUND;
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "Erro ao atualizar o agendamento");
  }
}

export async function createProposal(clientId: string, leadId: string, input: unknown): Promise<ActionResult> {
  if (!validId(leadId)) return BAD_ID;
  const parsed = proposalSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  try {
    const { supabase } = await assertPermission(clientId, "leads.write");
    const { error } = await supabase.from("crm_proposals").insert({ client_id: clientId, lead_id: leadId, ...parsed.data });
    if (error) throw error;
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "Erro ao criar a proposta");
  }
}

export async function setProposalStatus(clientId: string, proposalId: string, status: unknown): Promise<ActionResult> {
  const parsed = proposalStatusSchema.safeParse(status);
  if (!validId(proposalId) || !parsed.success) return BAD_ID;
  try {
    const { supabase } = await assertPermission(clientId, "leads.write");
    const { error, count } = await supabase
      .from("crm_proposals")
      .update({ status: parsed.data }, { count: "exact" })
      .eq("client_id", clientId)
      .eq("id", proposalId);
    if (error) throw error;
    if (!count) return NOT_FOUND;
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "Erro ao atualizar a proposta");
  }
}

/** Oportunidade do comercial da NASS vira cliente da agência. */
export async function convertLead(clientId: string, leadId: string): Promise<ActionResult<{ slug: string }>> {
  if (!validId(leadId)) return BAD_ID;
  try {
    const { supabase } = await assertPermission(clientId, "clients.manage");
    const { data: lead, error: readError } = await supabase
      .from("crm_leads")
      .select("name, company")
      .eq("client_id", clientId)
      .eq("id", leadId)
      .maybeSingle();
    if (readError) throw readError;
    if (!lead) return NOT_FOUND;
    const base = slugFromTitle(lead.company ?? lead.name).slice(0, 50).replace(/-+$/, "");
    for (const slug of [base, withSuffix(base), withSuffix(base)]) {
      const { error } = await supabase.rpc("convert_lead_to_client", { p_lead: leadId, p_slug: slug });
      if (!error) {
        revalidatePath("/", "layout");
        return { ok: true, data: { slug } };
      }
      if (error.code !== "23505") throw error;
    }
    return { ok: false, error: "Não foi possível gerar um endereço para o cliente" };
  } catch (error) {
    return actionError(error, "Erro ao converter em cliente");
  }
}

/* --------------------------------------------------------------- etapas */

export async function addStage(clientId: string, name: unknown): Promise<ActionResult> {
  const parsed = stageNameSchema.safeParse(name);
  if (!parsed.success) return invalid(parsed.error);
  try {
    const { supabase } = await assertPermission(clientId, "stages.manage");
    const { data: last, error: readError } = await supabase
      .from("crm_stages")
      .select("position")
      .eq("client_id", clientId)
      .eq("kind", "open")
      .order("position", { ascending: false })
      .limit(1);
    if (readError) throw readError;
    // As etapas finais ficam em 1000 e 1010: há espaço para ~90 etapas em aberto.
    const { error } = await supabase
      .from("crm_stages")
      .insert({ client_id: clientId, name: parsed.data, position: Math.min((last[0]?.position ?? 0) + 10, 999) });
    if (error) throw error;
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "Erro ao criar a etapa");
  }
}

export async function renameStage(clientId: string, stageId: string, name: unknown): Promise<ActionResult> {
  const parsed = stageNameSchema.safeParse(name);
  if (!validId(stageId)) return BAD_ID;
  if (!parsed.success) return invalid(parsed.error);
  try {
    const { supabase } = await assertPermission(clientId, "stages.manage");
    const { error } = await supabase.from("crm_stages").update({ name: parsed.data }).eq("client_id", clientId).eq("id", stageId);
    if (error) throw error;
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "Erro ao renomear a etapa");
  }
}

/** Define quais etapas contam como lead qualificado nas análises. */
export async function setStageQualified(clientId: string, stageId: string, qualified: boolean): Promise<ActionResult> {
  if (!validId(stageId) || typeof qualified !== "boolean") return BAD_ID;
  try {
    const { supabase } = await assertPermission(clientId, "stages.manage");
    const { error } = await supabase.from("crm_stages").update({ is_qualified: qualified }).eq("client_id", clientId).eq("id", stageId);
    if (error) throw error;
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "Erro ao salvar a etapa");
  }
}

/** Troca de lugar com a etapa em aberto vizinha. */
export async function shiftStage(clientId: string, stageId: string, direction: -1 | 1): Promise<ActionResult> {
  if (!validId(stageId) || (direction !== -1 && direction !== 1)) return BAD_ID;
  try {
    const { supabase } = await assertPermission(clientId, "stages.manage");
    const { data, error } = await supabase
      .from("crm_stages")
      .select("id, position")
      .eq("client_id", clientId)
      .eq("kind", "open")
      .order("position")
      .order("id");
    if (error) throw error;
    const index = data.findIndex((s) => s.id === stageId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= data.length) return { ok: true, data: undefined };
    const order = [...data];
    [order[index], order[target]] = [order[target], order[index]];
    for (const [i, stage] of order.entries()) {
      const position = (i + 1) * 10;
      if (stage.position === position) continue;
      const { error: updateError } = await supabase.from("crm_stages").update({ position }).eq("client_id", clientId).eq("id", stage.id);
      if (updateError) throw updateError;
    }
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "Erro ao reordenar");
  }
}

export async function deleteStage(clientId: string, stageId: string): Promise<ActionResult> {
  if (!validId(stageId)) return BAD_ID;
  try {
    const { supabase } = await assertPermission(clientId, "stages.manage");
    const { error, count } = await supabase.from("crm_stages").delete({ count: "exact" }).eq("client_id", clientId).eq("id", stageId);
    if (error) throw error;
    if (!count) return { ok: false, error: "Esta etapa não pode ser excluída" };
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "Erro ao excluir a etapa", {
      "23503": "Mova os cadastros desta etapa antes de excluí-la",
      "23514": "O funil precisa de ao menos uma etapa em aberto",
    });
  }
}
