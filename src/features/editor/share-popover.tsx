"use client";

import { useState, useTransition } from "react";
import { Check, Copy, ExternalLink, Link2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { updateFormSlug } from "@/actions/editor";
import { slugify } from "@/lib/slug";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/** Link público do formulário: ver, copiar, abrir e trocar o slug. */
export function SharePopover({
  formId,
  slug,
  baseUrl,
  published,
  flush,
  onSlugChange,
  onServerUpdatedAt,
}: {
  formId: string;
  slug: string;
  baseUrl: string;
  published: boolean;
  flush: () => Promise<boolean>;
  onSlugChange: (slug: string) => void;
  onServerUpdatedAt: (updatedAt: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(slug);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();
  const url = `${baseUrl}/f/${slug}`;
  const changed = draft !== slug;

  function copy() {
    navigator.clipboard.writeText(url).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      },
      () => toast.error("Não foi possível copiar"),
    );
  }

  function save() {
    setError(null);
    startTransition(async () => {
      // Grava o rascunho antes, para o controle de versão continuar consistente.
      if (!(await flush())) {
        setError("Salve as alterações pendentes antes de trocar o link.");
        return;
      }
      const result = await updateFormSlug(formId, draft);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onServerUpdatedAt(result.data.updatedAt);
      onSlugChange(result.data.slug);
      setDraft(result.data.slug);
      toast.success(published ? "Link alterado. O endereço anterior deixou de funcionar." : "Link alterado");
    });
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setDraft(slug);
          setError(null);
        }
      }}
    >
      <PopoverTrigger render={<Button variant="ghost" size="sm" aria-label="Link público" />}>
        <Link2 /> <span className="hidden xl:inline">Link</span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(92vw,26rem)] space-y-4 p-4">
        <div className="space-y-1">
          <p className="text-sm font-semibold">Link público</p>
          <p className="text-xs text-muted-foreground">
            {published ? "Qualquer pessoa com o link pode responder." : "O link passa a funcionar quando o formulário for publicado."}
          </p>
        </div>

        <div className="flex items-center gap-2 rounded-lg border bg-muted/40 py-1 pr-1 pl-3">
          <span className="min-w-0 flex-1 truncate font-mono text-xs" title={url}>
            {url}
          </span>
          <Button size="icon-sm" variant="ghost" aria-label="Copiar link" onClick={copy}>
            {copied ? <Check className="text-success" /> : <Copy />}
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Abrir página pública"
            disabled={!published}
            onClick={() => window.open(url, "_blank", "noopener,noreferrer")}
          >
            <ExternalLink />
          </Button>
        </div>

        <form
          className="space-y-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (changed) save();
          }}
        >
          <label htmlFor="slug-input" className="text-xs font-medium">
            Personalizar endereço
          </label>
          <div className="flex gap-2">
            <div className="flex min-w-0 flex-1 items-center rounded-md border bg-background pl-2.5 focus-within:ring-2 focus-within:ring-ring/50">
              <span className="shrink-0 font-mono text-xs text-muted-foreground">/f/</span>
              <Input
                id="slug-input"
                value={draft}
                maxLength={80}
                aria-invalid={!!error}
                onChange={(e) => {
                  setError(null);
                  // Mantém o formato válido enquanto digita (hífen final é permitido até salvar).
                  setDraft(e.target.value.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, ""));
                }}
                onBlur={() => setDraft((d) => slugify(d) || d)}
                className="h-8 border-0 pl-0.5 font-mono text-xs shadow-none focus-visible:ring-0"
              />
            </div>
            <Button type="submit" size="sm" disabled={!changed || pending}>
              {pending ? <Loader2 className="animate-spin" /> : null} Salvar
            </Button>
          </div>
          {error ? <p className="text-xs text-destructive">{error}</p> : <p className="text-[11px] text-muted-foreground">Letras minúsculas, números e hífens.</p>}
        </form>
      </PopoverContent>
    </Popover>
  );
}
