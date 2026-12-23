"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertAgency, assertPermission } from "@/lib/auth";
import type { ActionResult } from "@/lib/action-result";
import { createAdminClient } from "@/lib/supabase/admin";
import { actionError } from "./errors";
import { clientSchema, memberSchema } from "./validation";

const refresh = () => revalidatePath("/", "layout");
const invalid = (error: z.ZodError) =>
  ({ ok: false, error: "Confira os campos", fieldErrors: z.flattenError(error).fieldErrors as Record<string, string[]> }) as const;

export async function createClientRecord(input: unknown): Promise<ActionResult<{ slug: string }>> {
  const parsed = clientSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  try {
    const { supabase } = await assertAgency();
    const { name, slug, segment, city, contact_name, contact_email, contact_phone } = parsed.data;
    const { data, error } = await supabase
      .from("clients")
      .insert({ name, slug, segment, city, contact_name, contact_email, contact_phone })
      .select("slug")
      .single();
    if (error) throw error;
    refresh();
    return { ok: true, data };
  } catch (error) {
    return actionError(error, "Erro ao cadastrar o cliente", { "23505": "Já existe um cliente com este endereço" });
  }
}

export async function updateClientRecord(clientId: string, input: unknown): Promise<ActionResult> {
  const parsed = clientSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  try {
    const { supabase, client } = await assertPermission(clientId, "clients.manage");
    // O endereço não muda depois de criado: é o que aparece nos links salvos.
    const { name, segment, city, contact_name, contact_email, contact_phone, status } = parsed.data;
    const { error } = await supabase
      .from("clients")
      .update({ name, segment, city, contact_name, contact_email, contact_phone, ...(client.kind === "client" ? { status } : {}) })
      .eq("id", clientId);
    if (error) throw error;
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "Erro ao salvar o cliente");
  }
}

/**
 * Dá acesso a uma pessoa. Se ela ainda não tem conta, cria com uma senha
 * provisória, devolvida uma única vez para quem está cadastrando.
 */
export async function addMember(input: unknown): Promise<ActionResult<{ temporaryPassword: string | null }>> {
  const parsed = memberSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { email, fullName, role, clientId } = parsed.data;
  try {
    const { supabase, agencyRole } = await assertAgency();
    const agencyLevel = role === "owner" || role === "admin";
    // Conferido antes de criar a conta; o banco confere de novo.
    if (agencyLevel && agencyRole !== "owner") return { ok: false, error: "Só o dono pode conceder acesso da agência" };

    const password = randomBytes(12).toString("base64url");
    const { error: createError } = await createAdminClient().auth.admin.createUser({ email, password, email_confirm: true });
    const alreadyExists = createError?.code === "email_exists";
    if (createError && !alreadyExists) throw createError;

    const { error } = await supabase.rpc("add_member", {
      p_email: email,
      p_full_name: fullName,
      p_role: role,
      ...(agencyLevel ? {} : { p_client_id: clientId }),
    });
    if (error) throw error;
    refresh();
    return { ok: true, data: { temporaryPassword: alreadyExists ? null : password } };
  } catch (error) {
    return actionError(error, "Erro ao adicionar a pessoa");
  }
}

export async function removeMember(userId: string, clientId: string | null): Promise<ActionResult> {
  if (!z.uuid().safeParse(userId).success || (clientId && !z.uuid().safeParse(clientId).success)) return { ok: false, error: "ID inválido" };
  try {
    const { supabase } = await assertAgency();
    const { error } = await supabase.rpc("remove_member", { p_user_id: userId, ...(clientId ? { p_client_id: clientId } : {}) });
    if (error) throw error;
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return actionError(error, "Erro ao remover o acesso");
  }
}

export async function retryIntake(): Promise<ActionResult<{ processed: number }>> {
  try {
    const { supabase } = await assertAgency();
    const { data, error } = await supabase.rpc("retry_crm_intake");
    if (error) throw error;
    refresh();
    return { ok: true, data: { processed: data } };
  } catch (error) {
    return actionError(error, "Erro ao tentar novamente");
  }
}
