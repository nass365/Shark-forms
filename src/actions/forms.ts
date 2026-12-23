"use server";

import { revalidatePath } from "next/cache";
import { assertAdmin, UnauthorizedError } from "@/lib/auth";
import { createFormSchema, formDetailsSchema, uuidSchema } from "@/lib/validation/forms";
import { defaultDesignSettings, designSettingsSchema, emptyFormSchema, formSchemaSchema } from "@/lib/form-schema/schema";
import { getTemplate } from "@/lib/templates";
import { slugFromTitle, withSuffix } from "@/lib/slug";
import type { Json } from "@/types/database";
import type { ActionResult } from "@/lib/action-result";
import { getPublishIssues } from "@/lib/form-schema/publish";

const UNIQUE_VIOLATION = "23505";

function fail(error: unknown, fallback: string): { ok: false; error: string } {
  if (error instanceof UnauthorizedError) return { ok: false, error: "Sessão expirada ou acesso não autorizado." };
  console.error(fallback, error);
  return { ok: false, error: fallback };
}

function refresh() {
  revalidatePath("/", "layout");
}

/** Cria um formulário (em branco ou a partir de um modelo). Gera um slug único. */
export async function createForm(input: unknown): Promise<ActionResult<{ id: string; slug: string }>> {
  try {
    const parsed = createFormSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: "Dados inválidos", fieldErrors: parsed.error.flatten().fieldErrors };
    const { supabase } = await assertAdmin();
    const { title, description, templateId } = parsed.data;

    let schema: Json = emptyFormSchema() as unknown as Json;
    let design: Json = defaultDesignSettings() as unknown as Json;
    if (templateId) {
      const template = getTemplate(templateId);
      if (!template) return { ok: false, error: "Modelo não encontrado" };
      schema = formSchemaSchema.parse(template.schema) as unknown as Json;
      design = designSettingsSchema.parse(template.design) as unknown as Json;
    }

    let slug = slugFromTitle(title);
    for (let attempt = 0; attempt < 5; attempt++) {
      const { data, error } = await supabase
        .from("forms")
        .insert({ title, description: description || null, slug, schema, design_settings: design })
        .select("id, slug")
        .single();
      if (!error) {
        refresh();
        return { ok: true, data };
      }
      if (error.code !== UNIQUE_VIOLATION) throw error;
      slug = withSuffix(slugFromTitle(title));
    }
    return { ok: false, error: "Não foi possível gerar um link único. Tente outro título." };
  } catch (error) {
    return fail(error, "Erro ao criar formulário");
  }
}

/** Atualiza título, descrição, slug e Pixel ID. */
export async function updateFormDetails(id: string, input: unknown): Promise<ActionResult> {
  try {
    if (!uuidSchema.safeParse(id).success) return { ok: false, error: "ID inválido" };
    const parsed = formDetailsSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: "Dados inválidos", fieldErrors: parsed.error.flatten().fieldErrors };
    const { supabase } = await assertAdmin();
    const { title, description, slug, metaPixelId, clientId } = parsed.data;

    const { error, count } = await supabase
      .from("forms")
      .update({ title, description: description || null, slug, meta_pixel_id: metaPixelId || null, ...(clientId ? { client_id: clientId } : {}) }, { count: "exact" })
      .eq("id", id);
    if (error) {
      if (error.code === "23503") {
        return { ok: false, error: "Este formulário já gerou leads e não pode mudar de cliente. Duplique-o para usar em outro." };
      }
      if (error.code === UNIQUE_VIOLATION) {
        return { ok: false, error: "Este link já está em uso", fieldErrors: { slug: ["Este link já está em uso"] } };
      }
      throw error;
    }
    if (!count) return { ok: false, error: "Formulário não encontrado" };
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error, "Erro ao salvar formulário");
  }
}

/** Duplica como rascunho, com título "(cópia)" e slug novo. */
export async function duplicateForm(id: string): Promise<ActionResult<{ id: string }>> {
  try {
    if (!uuidSchema.safeParse(id).success) return { ok: false, error: "ID inválido" };
    const { supabase } = await assertAdmin();
    const { data: source, error: readError } = await supabase
      .from("forms")
      .select("client_id, title, description, slug, schema, design_settings, meta_pixel_id, tracking_settings")
      .eq("id", id)
      .maybeSingle();
    if (readError) throw readError;
    if (!source) return { ok: false, error: "Formulário não encontrado" };

    const title = `${source.title} (cópia)`.slice(0, 200);
    for (let attempt = 0; attempt < 5; attempt++) {
      const { data, error } = await supabase
        .from("forms")
        .insert({
          client_id: source.client_id,
          title,
          description: source.description,
          slug: withSuffix(source.slug),
          schema: source.schema,
          design_settings: source.design_settings,
          meta_pixel_id: source.meta_pixel_id,
          tracking_settings: source.tracking_settings,
          status: "draft",
        })
        .select("id")
        .single();
      if (!error) {
        refresh();
        return { ok: true, data };
      }
      if (error.code !== UNIQUE_VIOLATION) throw error;
    }
    return { ok: false, error: "Não foi possível gerar um link único" };
  } catch (error) {
    return fail(error, "Erro ao duplicar formulário");
  }
}

/** Exclui o formulário. Respostas e eventos são removidos em cascata. */
export async function deleteForm(id: string): Promise<ActionResult> {
  try {
    if (!uuidSchema.safeParse(id).success) return { ok: false, error: "ID inválido" };
    const { supabase } = await assertAdmin();
    const { error, count } = await supabase.from("forms").delete({ count: "exact" }).eq("id", id);
    if (error) throw error;
    if (!count) return { ok: false, error: "Formulário não encontrado" };
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error, "Erro ao excluir formulário");
  }
}

/**
 * Publica: valida o schema do rascunho e congela uma cópia em published_schema.
 * Formulários sem perguntas não podem ser publicados.
 */
export async function publishForm(id: string): Promise<ActionResult> {
  try {
    if (!uuidSchema.safeParse(id).success) return { ok: false, error: "ID inválido" };
    const { supabase } = await assertAdmin();
    const { data: form, error: readError } = await supabase
      .from("forms")
      .select("schema, design_settings")
      .eq("id", id)
      .maybeSingle();
    if (readError) throw readError;
    if (!form) return { ok: false, error: "Formulário não encontrado" };

    const schema = formSchemaSchema.safeParse(form.schema);
    if (!schema.success) return { ok: false, error: "A estrutura do formulário é inválida e precisa ser corrigida no editor." };
    const issues = getPublishIssues(schema.data);
    if (issues.length > 0) {
      return { ok: false, error: issues.length === 1 ? issues[0].message : `${issues[0].message} (+${issues.length - 1} pendências)` };
    }
    const design = designSettingsSchema.safeParse(form.design_settings ?? {});

    const { error } = await supabase
      .from("forms")
      .update({
        status: "published",
        published_schema: schema.data as unknown as Json,
        published_design_settings: (design.success ? design.data : defaultDesignSettings()) as unknown as Json,
        published_at: new Date().toISOString(),
      })
      .eq("id", id);
    if (error) throw error;
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error, "Erro ao publicar formulário");
  }
}

/** Despublica: o link público deixa de funcionar imediatamente. */
export async function unpublishForm(id: string): Promise<ActionResult> {
  try {
    if (!uuidSchema.safeParse(id).success) return { ok: false, error: "ID inválido" };
    const { supabase } = await assertAdmin();
    const { error, count } = await supabase
      .from("forms")
      .update(
        { status: "draft", published_schema: null, published_design_settings: null, published_at: null },
        { count: "exact" },
      )
      .eq("id", id);
    if (error) throw error;
    if (!count) return { ok: false, error: "Formulário não encontrado" };
    refresh();
    return { ok: true, data: undefined };
  } catch (error) {
    return fail(error, "Erro ao despublicar formulário");
  }
}
