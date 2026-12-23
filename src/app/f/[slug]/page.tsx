import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { isValidSlug } from "@/lib/slug";
import { parseDesignSettings, parseFormSchema } from "@/lib/form-schema/schema";
import { issueFormToken } from "@/lib/form-token";
import { parseTrackingSettings } from "@/lib/tracking/settings";
import { PublicForm } from "@/features/tracking/public-form";

export const metadata: Metadata = { robots: { index: false, follow: false } };

type Params = Promise<{ slug: string }>;

/**
 * Página pública, montada no servidor: só formulários publicados, um link por vez.
 * É a ÚNICA página que pode carregar o Meta Pixel.
 */
export default function PublicFormPage({ params }: { params: Params }) {
  return (
    <Suspense fallback={<div className="fixed inset-0 animate-pulse bg-muted/40" />}>
      <PublicFormData params={params} />
    </Suspense>
  );
}

async function PublicFormData({ params }: { params: Params }) {
  const { slug } = await params;
  if (!isValidSlug(slug)) notFound();

  // Lido no servidor: o banco não permite que o público liste formulários.
  // Só as colunas da versão publicada, e só deste link.
  const supabase = createAdminClient();
  const { data: form, error } = await supabase
    .from("forms")
    .select("id, slug, title, published_schema, published_design_settings, meta_pixel_id, tracking_settings")
    .eq("slug", slug)
    .eq("status", "published")
    .maybeSingle();
  // Falha do banco não é "formulário inexistente": precisa aparecer nos registros.
  if (error) throw new Error(`[form] falha ao carregar "${slug}": ${error.message}`);
  if (!form) notFound();

  const schema = parseFormSchema(form.published_schema);
  if (!schema) notFound();

  return (
    <>
      <title>{form.title}</title>
      <PublicForm
        schema={schema}
        design={parseDesignSettings(form.published_design_settings)}
        slug={form.slug}
        token={issueFormToken(form.id)}
        formTitle={form.title}
        pixelId={form.meta_pixel_id}
        tracking={parseTrackingSettings(form.tracking_settings)}
      />
    </>
  );
}
