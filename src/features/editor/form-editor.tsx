"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence } from "framer-motion";
import type { DesignSettings, FormSchema } from "@/lib/form-schema/schema";
import { parseDesignSettings, parseFormSchema } from "@/lib/form-schema/schema";
import { stableStringify } from "@/lib/stable-stringify";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { EditorProvider, useEditor, useEditorStore } from "./context";
import type { EditorDoc } from "./store";
import { useAutosave } from "./use-autosave";
import { EditorHeader } from "./editor-header";
import { ElementLibrary } from "./element-library";
import { Canvas } from "./canvas";
import { Inspector } from "./inspector";
import { PreviewOverlay } from "./preview-overlay";
import { CapiProvider } from "./tracking-panel";
import type { CapiAvailability } from "@/lib/tracking/capi";

export type EditorInitialData = {
  formId: string;
  slug: string;
  updatedAt: string;
  status: "draft" | "published";
  doc: EditorDoc;
  published: { schema: unknown; design: unknown } | null;
  siteUrl: string | null;
  /** Quais tokens da Conversions API existem no servidor (sem os valores). */
  capi: CapiAvailability;
};

type PublishedSnapshot = { schema: FormSchema; design: DesignSettings } | null;

function toSnapshot(raw: { schema: unknown; design: unknown } | null): PublishedSnapshot {
  if (!raw) return null;
  const schema = parseFormSchema(raw.schema);
  if (!schema) return null;
  return { schema, design: parseDesignSettings(raw.design) };
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

export function FormEditor({ initial }: { initial: EditorInitialData }) {
  return (
    <EditorProvider formId={initial.formId} initial={initial.doc}>
      <CapiProvider value={initial.capi}>
        <EditorShell initial={initial} />
      </CapiProvider>
    </EditorProvider>
  );
}

function EditorShell({ initial }: { initial: EditorInitialData }) {
  const store = useEditorStore();
  const { status, flush, setServerUpdatedAt } = useAutosave(initial.formId, initial.updatedAt);
  const [pubStatus, setPubStatus] = useState(initial.status);
  const [slug, setSlug] = useState(initial.slug);
  const [snapshot, setSnapshot] = useState<PublishedSnapshot>(() => toSnapshot(initial.published));
  const [previewOpen, setPreviewOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const schema = useEditor((s) => s.doc.schema);
  const design = useEditor((s) => s.doc.design);

  const hasUnpublishedChanges = useMemo(() => {
    if (pubStatus !== "published") return false;
    if (!snapshot) return true;
    return stableStringify({ schema, design }) !== stableStringify(snapshot);
  }, [pubStatus, snapshot, schema, design]);

  const onPublication = useCallback((next: "draft" | "published", raw: unknown) => {
    setPubStatus(next);
    setSnapshot(toSnapshot(raw as { schema: unknown; design: unknown } | null));
  }, []);

  // Atalhos globais do editor.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (previewOpen) return;
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      const state = store.getState();

      if (key === "s") {
        e.preventDefault();
        void flush();
        return;
      }
      // Em campos de texto, desfazer/refazer nativo do navegador continua valendo.
      if (isEditableTarget(e.target)) return;

      if (key === "z" && !e.shiftKey) {
        e.preventDefault();
        state.undo();
      } else if ((key === "z" && e.shiftKey) || key === "y") {
        e.preventDefault();
        state.redo();
      } else if (key === "d") {
        const id = state.selectedId;
        if (id && state.doc.schema.blocks.some((b) => b.id === id)) {
          e.preventDefault();
          state.duplicateBlock(id);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [store, flush, previewOpen]);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background">
      <EditorHeader
        formId={initial.formId}
        status={status}
        flush={flush}
        publication={{ status: pubStatus, slug, hasUnpublishedChanges }}
        siteUrl={initial.siteUrl}
        onSlugChange={setSlug}
        onPublication={onPublication}
        onServerUpdatedAt={setServerUpdatedAt}
        onPreview={() => {
          void flush();
          setPreviewOpen(true);
        }}
        onOpenInspector={() => setInspectorOpen(true)}
      />

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[248px_minmax(0,1fr)_340px]">
        <aside aria-label="Biblioteca de elementos" className="hidden min-h-0 border-r bg-sidebar lg:block">
          <ElementLibrary />
        </aside>
        <main className="min-h-0 overflow-y-auto">
          <Canvas />
        </main>
        <aside aria-label="Configurações" className="hidden min-h-0 border-l bg-background lg:block">
          <Inspector />
        </aside>
      </div>

      <Sheet open={inspectorOpen} onOpenChange={setInspectorOpen}>
        <SheetContent side="right" className="w-[min(100vw,380px)] p-0 sm:max-w-none">
          <SheetTitle className="sr-only">Configurações</SheetTitle>
          <div className="h-full pt-10">
            <Inspector />
          </div>
        </SheetContent>
      </Sheet>

      <AnimatePresence>{previewOpen ? <PreviewOverlay onClose={() => setPreviewOpen(false)} /> : null}</AnimatePresence>
    </div>
  );
}
