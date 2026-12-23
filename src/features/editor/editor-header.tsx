"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  CloudOff,
  ExternalLink,
  Eye,
  Globe,
  GlobeLock,
  Link2,
  Loader2,
  Redo2,
  SlidersHorizontal,
  Undo2,
} from "lucide-react";
import { toast } from "sonner";
import { publishForm, unpublishForm } from "@/actions/forms";
import { getPublicationState } from "@/actions/editor";
import { getPublishIssues } from "@/lib/form-schema/publish";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useEditor, useEditorStore } from "./context";
import type { SaveStatus } from "./use-autosave";
import { SharePopover } from "./share-popover";

export type Publication = { status: "draft" | "published"; slug: string; hasUnpublishedChanges: boolean };

function SaveIndicator({ status, onRetry }: { status: SaveStatus; onRetry: () => void }) {
  if (status.state === "saving" || status.state === "pending") {
    return (
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
        <Loader2 className="size-3.5 animate-spin" /> Salvando…
      </span>
    );
  }
  if (status.state === "error") {
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <button type="button" onClick={onRetry} className="flex items-center gap-1.5 text-xs font-medium text-destructive" aria-live="assertive" />
          }
        >
          <CloudOff className="size-3.5" /> {status.conflict ? "Conflito de versão" : "Não salvo"}
        </TooltipTrigger>
        <TooltipContent className="max-w-64">{status.message}</TooltipContent>
      </Tooltip>
    );
  }
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
      <Check className="size-3.5 text-success" /> Salvo
    </span>
  );
}

export function EditorHeader({
  formId,
  status,
  flush,
  publication,
  onPublication,
  onServerUpdatedAt,
  onPreview,
  onOpenInspector,
  siteUrl,
  onSlugChange,
}: {
  formId: string;
  status: SaveStatus;
  flush: () => Promise<boolean>;
  publication: Publication;
  onPublication: (status: "draft" | "published", publishedSnapshot: unknown) => void;
  onServerUpdatedAt: (updatedAt: string) => void;
  onPreview: () => void;
  onOpenInspector: () => void;
  /** Domínio configurado (NEXT_PUBLIC_SITE_URL); sem ele, usa o endereço atual. */
  siteUrl: string | null;
  onSlugChange: (slug: string) => void;
}) {
  const store = useEditorStore();
  const title = useEditor((s) => s.doc.title);
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const schema = useEditor((s) => s.doc.schema);
  const issues = getPublishIssues(schema);
  const [pending, startTransition] = useTransition();
  const [issuesOpen, setIssuesOpen] = useState(false);
  const published = publication.status === "published";
  const baseUrl = siteUrl ?? (typeof window !== "undefined" ? window.location.origin : "");
  const publicUrl = `${baseUrl}/f/${publication.slug}`;

  function refreshPublication() {
    return getPublicationState(formId).then((r) => {
      if (r.ok) {
        onServerUpdatedAt(r.data.updatedAt);
        onPublication(r.data.status, r.data.status === "published" ? { schema: r.data.publishedSchema, design: r.data.publishedDesign } : null);
      }
    });
  }

  function publish() {
    if (issues.length > 0) {
      setIssuesOpen(true);
      return;
    }
    startTransition(async () => {
      const saved = await flush();
      if (!saved) {
        toast.error("Salve as alterações antes de publicar.");
        return;
      }
      const result = await publishForm(formId);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      await refreshPublication();
      toast.success(published ? "Alterações publicadas" : "Formulário publicado", {
        action: { label: "Copiar link", onClick: () => void navigator.clipboard.writeText(publicUrl) },
      });
    });
  }

  function unpublish() {
    startTransition(async () => {
      const result = await unpublishForm(formId);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      await refreshPublication();
      toast.success("Formulário despublicado. O link público foi desativado.");
    });
  }

  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-background px-2 sm:px-3">
      <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Voltar para Meus formulários" nativeButton={false} render={<Link href="/forms" />} />}>
          <ArrowLeft />
        </TooltipTrigger>
        <TooltipContent>Meus formulários</TooltipContent>
      </Tooltip>

      <div className="flex min-w-0 items-center gap-2">
        <input
          aria-label="Título do formulário"
          value={title}
          maxLength={200}
          onChange={(e) => store.getState().setTitle(e.target.value)}
          onBlur={(e) => {
            if (!e.target.value.trim()) store.getState().setTitle("Formulário sem título");
          }}
          className="w-[clamp(8rem,24vw,22rem)] truncate rounded-md px-2 py-1 text-sm font-semibold outline-none hover:bg-muted focus:bg-muted"
        />
        {published ? (
          <Badge className="hidden bg-success/15 text-success sm:inline-flex">
            <span className="size-1.5 rounded-full bg-success" /> Publicado
          </Badge>
        ) : (
          <Badge variant="secondary" className="hidden sm:inline-flex">
            Rascunho
          </Badge>
        )}
        {published && publication.hasUnpublishedChanges ? (
          <Badge variant="outline" className="hidden border-amber-500/40 text-amber-700 lg:inline-flex dark:text-amber-300">
            Alterações não publicadas
          </Badge>
        ) : null}
      </div>

      <div className="ml-auto flex items-center gap-1 sm:gap-2">
        <div className="hidden px-2 md:block">
          <SaveIndicator status={status} onRetry={() => void flush()} />
        </div>

        <div className="flex items-center">
          <Tooltip>
            <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Desfazer" disabled={!canUndo} onClick={() => store.getState().undo()} />}>
              <Undo2 />
            </TooltipTrigger>
            <TooltipContent>
              Desfazer <Kbd>Ctrl Z</Kbd>
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Refazer" disabled={!canRedo} onClick={() => store.getState().redo()} />}>
              <Redo2 />
            </TooltipTrigger>
            <TooltipContent>
              Refazer <Kbd>Ctrl Shift Z</Kbd>
            </TooltipContent>
          </Tooltip>
        </div>

        <Button variant="ghost" size="icon-sm" className="lg:hidden" aria-label="Configurações do elemento" onClick={onOpenInspector}>
          <SlidersHorizontal />
        </Button>

        <SharePopover
          formId={formId}
          slug={publication.slug}
          baseUrl={baseUrl}
          published={published}
          flush={flush}
          onSlugChange={onSlugChange}
          onServerUpdatedAt={onServerUpdatedAt}
        />

        <Button variant="outline" size="sm" onClick={onPreview}>
          <Eye /> <span className="hidden sm:inline">Visualizar</span>
        </Button>

        <Popover open={issuesOpen && issues.length > 0} onOpenChange={setIssuesOpen}>
          <PopoverTrigger
            render={
              <Button
                size="sm"
                disabled={pending || (published && !publication.hasUnpublishedChanges && issues.length === 0)}
                onClick={(e) => {
                  e.preventDefault();
                  publish();
                }}
              />
            }
          >
            {pending ? <Loader2 className="animate-spin" /> : issues.length > 0 ? <AlertTriangle /> : <Globe />}
            {published ? (publication.hasUnpublishedChanges ? "Publicar alterações" : "Publicado") : "Publicar"}
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80 p-0">
            <div className="border-b px-3 py-2.5">
              <p className="text-sm font-semibold">Antes de publicar</p>
              <p className="text-xs text-muted-foreground">Resolva {issues.length === 1 ? "a pendência" : `as ${issues.length} pendências`}:</p>
            </div>
            <ul className="max-h-72 overflow-y-auto p-1">
              {issues.map((issue, i) => (
                <li key={i}>
                  <button
                    type="button"
                    className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted"
                    onClick={() => {
                      if (issue.target !== "form") store.getState().select(issue.target, issue.message.includes("Lógica") ? "logic" : "element");
                      setIssuesOpen(false);
                    }}
                  >
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-300" />
                    {issue.message}
                  </button>
                </li>
              ))}
            </ul>
          </PopoverContent>
        </Popover>

        {published ? (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" size="icon-sm" aria-label="Opções de publicação" />}>
              <ChevronDown />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem
                onClick={() =>
                  navigator.clipboard.writeText(publicUrl).then(
                    () => toast.success("Link copiado"),
                    () => toast.error("Não foi possível copiar"),
                  )
                }
              >
                <Link2 /> Copiar link
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => window.open(publicUrl, "_blank", "noopener,noreferrer")}>
                <ExternalLink /> Abrir página pública
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={unpublish}>
                <GlobeLock /> Despublicar
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    </header>
  );
}
