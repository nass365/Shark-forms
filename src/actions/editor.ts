"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertAdmin, UnauthorizedError } from "@/lib/auth";
import { designSettingsSchema, formSchemaSchema } from "@/lib/form-schema/schema";
import { splitTrackingConfig, trackingConfigSchema } from "@/lib/tracking/settings";
import { formDetailsSchema, uuidSchema } from "@/lib/validation/forms";
import type { ActionResult } from "@/lib/action-result";
import type { Json } from "@/types/database";

const draftSchema = z.object({
  title: z.string().trim().min(1, "Informe um título").max(200),
  schema: formSchemaSchema,
  design: designSettingsSchema,
  tracking: trackingConfigSchema,
});

export type SaveDraftResult = ActionResult<{ updatedAt: string }> & { conflict?: boolean };

/**
 * Salvamento automático do editor. Usa controle otimista de concorrência:
 * só grava se `updated_at` ainda for o que o editor conhece. Assim, duas abas
 * abertas não sobrescrevem silenciosamente o trabalho uma da outra.
 */
export async function saveFormDraft(formId: string, expectedUpdatedAt: string, input: unknown): Promise<SaveDraftResult> {
  try {
    if (!uuidSchema.safeParse(formId).success) return { ok: false, error: "ID inválido" };
    const parsed = draftSchema.safeParse(input);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return { ok: false, error: `Dados inválidos: ${issue?.path.join(".")} ${issue?.message ?? ""}`.trim() };
    }
    const { supabase } = await assertAdmin();
    const { pixelId, settings: tracking } = splitTrackingConfig(parsed.data.tracking);
    // Perguntas de contato precisam existir no formulário.
    const blockIds = new Set(parsed.data.schema.blocks.map((b) => b.id));
    tracking.contactBlockIds = tracking.contactBlockIds.filter((id) => blockIds.has(id));

    const { data, error } = await supabase
      .from("forms")
      .update({
        title: parsed.data.title,
        schema: parsed.data.schema as unknown as Json,
        design_settings: parsed.data.design as unknown as Json,
        meta_pixel_id: pixelId,
        tracking_settings: tracking as unknown as Json,
      })
      .eq("id", formId)
      .eq("updated_at", expectedUpdatedAt)
      .select("updated_at")
      .maybeSingle();
    if (error) throw error;

    if (!data) {
      const { data: exists } = await supabase.from("forms").select("id").eq("id", formId).maybeSingle();
      if (!exists) return { ok: false, error: "Formulário não encontrado" };
      return {
        ok: false,
        conflict: true,
        error: "Este formulário foi alterado em outra aba ou dispositivo. Recarregue para ver a versão mais recente.",
      };
    }

    return { ok: true, data: { updatedAt: data.updated_at } };
  } catch (error) {
    if (error instanceof UnauthorizedError) return { ok: false, error: "Sessão expirada. Entre novamente." };
    console.error("Erro ao salvar rascunho", error);
    return { ok: false, error: "Não foi possível salvar. Tentando novamente…" };
  }
}

/**
 * Troca o slug (link público) a partir do editor. Devolve o novo updated_at
 * para o salvamento automático continuar sem conflito.
 */
export async function updateFormSlug(formId: string, slug: unknown): Promise<ActionResult<{ slug: string; updatedAt: string }>> {
  try {
    if (!uuidSchema.safeParse(formId).success) return { ok: false, error: "ID inválido" };
    const parsed = formDetailsSchema.shape.slug.safeParse(slug);
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Link inválido" };
    const { supabase } = await assertAdmin();
    const { data, error } = await supabase
      .from("forms")
      .update({ slug: parsed.data })
      .eq("id", formId)
      .select("slug, updated_at")
      .maybeSingle();
    if (error) {
      if (error.code === "23505") return { ok: false, error: "Este link já está em uso por outro formulário" };
      throw error;
    }
    if (!data) return { ok: false, error: "Formulário não encontrado" };
    revalidatePath("/", "layout");
    return { ok: true, data: { slug: data.slug, updatedAt: data.updated_at } };
  } catch (error) {
    if (error instanceof UnauthorizedError) return { ok: false, error: "Sessão expirada. Entre novamente." };
    console.error("Erro ao alterar link", error);
    return { ok: false, error: "Não foi possível alterar o link" };
  }
}

/** Estado de publicação (usado pelo editor depois de publicar/despublicar). */
export async function getPublicationState(formId: string): Promise<
  ActionResult<{ status: "draft" | "published"; publishedSchema: unknown; publishedDesign: unknown; updatedAt: string }>
> {
  try {
    if (!uuidSchema.safeParse(formId).success) return { ok: false, error: "ID inválido" };
    const { supabase } = await assertAdmin();
    const { data, error } = await supabase
      .from("forms")
      .select("status, published_schema, published_design_settings, updated_at")
      .eq("id", formId)
      .maybeSingle();
    if (error) throw error;
    if (!data) return { ok: false, error: "Formulário não encontrado" };
    revalidatePath("/forms");
    return {
      ok: true,
      data: {
        status: data.status,
        publishedSchema: data.published_schema,
        publishedDesign: data.published_design_settings,
        updatedAt: data.updated_at,
      },
    };
  } catch (error) {
    if (error instanceof UnauthorizedError) return { ok: false, error: "Sessão expirada. Entre novamente." };
    console.error("Erro ao ler publicação", error);
    return { ok: false, error: "Erro ao consultar o formulário" };
  }
}
