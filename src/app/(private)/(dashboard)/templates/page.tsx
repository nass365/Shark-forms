import type { Metadata } from "next";
import { PageHeader } from "@/components/app/page-header";
import { TemplateGallery } from "@/components/templates/template-gallery";
import { TEMPLATES } from "@/lib/templates";
import { BLOCK_TYPE_LABELS } from "@/lib/form-schema/schema";

export const metadata: Metadata = { title: "Modelos" };

export default function TemplatesPage() {
  const templates = TEMPLATES.map((t) => ({
    id: t.id,
    name: t.name,
    category: t.category,
    description: t.description,
    color: t.design.buttonColor ?? "#4f46e5",
    questions: t.schema.blocks.map((b) => ({ id: b.id, title: b.title, type: BLOCK_TYPE_LABELS[b.type] })),
  }));

  return (
    <div className="space-y-8">
      <PageHeader
        title="Modelos"
        description="Pontos de partida prontos. Ao usar um modelo, uma cópia editável é criada em Meus formulários."
      />
      <TemplateGallery templates={templates} />
    </div>
  );
}
