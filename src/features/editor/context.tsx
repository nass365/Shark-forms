"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { createEditorStore, type EditorDoc, type EditorState, type EditorStore } from "./store";

const EditorContext = createContext<EditorStore | null>(null);
const FormIdContext = createContext<string>("");

export function EditorProvider({ formId, initial, children }: { formId: string; initial: EditorDoc; children: ReactNode }) {
  const [store] = useState(() => createEditorStore(initial));
  return (
    <FormIdContext value={formId}>
      <EditorContext value={store}>{children}</EditorContext>
    </FormIdContext>
  );
}

export function useFormId(): string {
  return useContext(FormIdContext);
}

export function useEditorStore(): EditorStore {
  const store = useContext(EditorContext);
  if (!store) throw new Error("useEditor deve ser usado dentro de <EditorProvider>");
  return store;
}

/** Seleciona parte do estado. Para objetos/arrays derivados use useEditorShallow. */
export function useEditor<T>(selector: (state: EditorState) => T): T {
  return useStore(useEditorStore(), selector);
}

export function useEditorShallow<T>(selector: (state: EditorState) => T): T {
  return useStore(useEditorStore(), useShallow(selector));
}
