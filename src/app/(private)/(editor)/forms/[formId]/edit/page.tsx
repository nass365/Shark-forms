import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, Loader2 } from "lucide-react";
import { requireAdmin } from "@/lib/auth";
import { parseDesignSettings, parseFormSchema } from "@/lib/form-schema/schema";
import { uuidSchema } from "@/lib/validation/forms";
import { getConfiguredSiteUrl } from "@/lib/env";
import { toTrackingConfig } from "@/lib/tracking/settings";
import { capiAvailability } from "@/lib/tracking/capi";
import { Button } from "@/components/ui/button";
import { FormEditor } from "@/features/editor/form-editor";

export const metadata: Metadata = { title: "Editor" };

export default function EditFormPage({ params }: PageProps<"/forms/[formId]/edit">) {
  return (
    <Suspense fallback={<EditorLoading />}>
      <EditorData params={params} />
    </Suspense>
  );
}

async function EditorData({ params }: { params: Promise<{ formId: string }> }) {
  const { formId } = await params;
  if (!uuidSchema.safeParse(formId).success) notFound();

  const { supabase } = await requireAdmin();
  const { data: form, error } = await supabase
    .from("forms")
    .select(
      "id, title, slug, status, schema, design_settings, meta_pixel_id, tracking_settings, published_schema, published_design_settings, updated_at",
    )
    .eq("id", formId)
    .maybeSingle();
  if (error) throw error;
  if (!form) notFound();

  const schema = parseFormSchema(form.schema);
  if (!schema) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
        <AlertTriangle className="size-8 text-destructive" />
        <div>
          <h1 className="text-lg font-semibold">Não foi possível abrir este formulário</h1>
          <p className="max-w-md text-sm text-muted-foreground">
            A estrutura salva no banco não é válida. Nenhuma alteração foi feita; corrija o JSON da coluna
            <code className="mx-1 rounded bg-muted px-1">schema</code>ou restaure uma cópia.
          </p>
        </div>
        <Button variant="outline" nativeButton={false} render={<Link href="/forms" />}>
          Voltar para Meus formulários
        </Button>
      </div>
    );
  }

  return (
    <FormEditor
      initial={{
        formId: form.id,
        slug: form.slug,
        siteUrl: getConfiguredSiteUrl(),
        updatedAt: form.updated_at,
        status: form.status,
        doc: {
          title: form.title,
          schema,
          design: parseDesignSettings(form.design_settings),
          tracking: toTrackingConfig(form.meta_pixel_id, form.tracking_settings),
        },
        capi: capiAvailability(),
        published:
          form.status === "published" ? { schema: form.published_schema, design: form.published_design_settings } : null,
      }}
    />
  );
}

function EditorLoading() {
  return (
    <div className="flex h-dvh items-center justify-center text-sm text-muted-foreground">
      <Loader2 className="mr-2 size-4 animate-spin" /> Carregando editor…
    </div>
  );
}
