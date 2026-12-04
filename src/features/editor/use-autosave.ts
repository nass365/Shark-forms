"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { saveFormDraft, type SaveDraftResult } from "@/actions/editor";
import { useEditorStore } from "./context";
import type { EditorDoc } from "./store";

export type SaveStatus =
  | { state: "saved"; at: Date | null }
  | { state: "pending" }
  | { state: "saving" }
  | { state: "error"; message: string; conflict: boolean };

const DEBOUNCE_MS = 800;
const RETRY_MS = 5000;

type SaveFn = (formId: string, expectedUpdatedAt: string, doc: EditorDoc) => Promise<SaveDraftResult>;

/**
 * Salva o documento no Supabase após uma pausa nas edições. Garante uma
 * gravação por vez, refaz se houve alterações durante o envio e tenta de novo
 * em caso de falha temporária. Conflitos (outra aba) param o salvamento.
 */
export function useAutosave(formId: string, initialUpdatedAt: string, save: SaveFn = saveFormDraft) {
  const store = useEditorStore();
  const [status, setStatus] = useState<SaveStatus>({ state: "saved", at: null });
  const updatedAtRef = useRef(initialUpdatedAt);
  const savedDocRef = useRef<EditorDoc>(store.getState().doc);
  const inFlightRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const conflictRef = useRef(false);
  const retryRef = useRef<(() => Promise<boolean>) | null>(null);

  const flush = useCallback(async (): Promise<boolean> => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    // Repete até o documento salvo ser o atual (edições durante o envio).
    for (;;) {
      if (conflictRef.current) return false;
      if (inFlightRef.current) {
        // Uma gravação já está em andamento; aguarda e tenta de novo.
        await new Promise((r) => setTimeout(r, 120));
        continue;
      }
      const doc = store.getState().doc;
      if (doc === savedDocRef.current) {
        setStatus((s) => (s.state === "saved" ? s : { state: "saved", at: new Date() }));
        return true;
      }
      inFlightRef.current = true;
      setStatus({ state: "saving" });
      const result = await save(formId, updatedAtRef.current, doc);
      inFlightRef.current = false;

      if (result.ok) {
        updatedAtRef.current = result.data.updatedAt;
        savedDocRef.current = doc;
        continue;
      }
      if (result.conflict) conflictRef.current = true;
      setStatus({ state: "error", message: result.error, conflict: !!result.conflict });
      if (!result.conflict) timerRef.current = setTimeout(() => void retryRef.current?.(), RETRY_MS);
      return false;
    }
  }, [formId, save, store]);

  useEffect(() => {
    retryRef.current = flush;
  }, [flush]);

  useEffect(() => {
    const unsubscribe = store.subscribe((state, prev) => {
      if (state.doc === prev.doc || conflictRef.current) return;
      setStatus({ state: "pending" });
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => void flush(), DEBOUNCE_MS);
    });
    return () => {
      unsubscribe();
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [store, flush]);

  // Avisa antes de sair com alterações não salvas.
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (store.getState().doc !== savedDocRef.current) {
        e.preventDefault();
        void flush();
      }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [store, flush]);

  /** Atualiza a referência de concorrência (ex.: após publicar). */
  const setServerUpdatedAt = useCallback((updatedAt: string) => {
    updatedAtRef.current = updatedAt;
  }, []);

  return { status, flush, setServerUpdatedAt };
}
