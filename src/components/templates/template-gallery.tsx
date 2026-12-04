"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, ListChecks } from "lucide-react";
import { toast } from "sonner";
import { createForm } from "@/actions/forms";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";

export type TemplateSummary = {
  id: string;
  name: string;
  category: string;
  description: string;
  color: string;
  questions: { id: string; title: string; type: string }[];
};

export function TemplateGallery({ templates }: { templates: TemplateSummary[] }) {
  const router = useRouter();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  function applyTemplate(t: TemplateSummary) {
    setPendingId(t.id);
    startTransition(async () => {
      const result = await createForm({ title: t.name, description: t.description, templateId: t.id });
      setPendingId(null);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(`“${t.name}” adicionado aos seus formulários`);
      router.push(`/forms/${result.data.id}/edit`);
    });
  }

  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {templates.map((t) => (
        <Card key={t.id} className="overflow-hidden pt-0">
          <div
            className="relative h-28 overflow-hidden"
            style={{ background: `linear-gradient(135deg, ${t.color}, color-mix(in oklch, ${t.color} 55%, white))` }}
          >
            <div className="absolute inset-x-5 bottom-0 translate-y-3 rounded-t-xl bg-card/95 p-3 shadow-lg">
              <p className="line-clamp-1 text-xs font-medium text-muted-foreground">1 → {t.questions[0]?.title}</p>
            </div>
          </div>
          <CardHeader className="pt-3">
            <Badge variant="secondary" className="w-fit">
              {t.category}
            </Badge>
            <CardTitle className="pt-1">{t.name}</CardTitle>
            <CardDescription>{t.description}</CardDescription>
          </CardHeader>
          <CardContent className="flex-1">
            <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <ListChecks className="size-3.5" /> {t.questions.length} perguntas
            </p>
            <ul className="space-y-1 text-sm">
              {t.questions.slice(0, 4).map((q) => (
                <li key={q.id} className="flex items-center justify-between gap-3">
                  <span className="truncate">{q.title}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{q.type}</span>
                </li>
              ))}
              {t.questions.length > 4 ? (
                <li className="text-xs text-muted-foreground">+ {t.questions.length - 4} outras</li>
              ) : null}
            </ul>
          </CardContent>
          <CardFooter>
            <Button className="w-full" disabled={pendingId !== null} onClick={() => applyTemplate(t)}>
              {pendingId === t.id ? <Spinner /> : null} Usar modelo <ArrowRight />
            </Button>
          </CardFooter>
        </Card>
      ))}
    </div>
  );
}
