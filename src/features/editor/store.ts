import { createStore } from "zustand/vanilla";
import type {
  Block,
  BlockType,
  DesignSettings,
  EndingScreen,
  FormSchema,
  LogicRule,
  WelcomeScreen,
} from "@/lib/form-schema/schema";
import { cloneBlock, createBlock, createEnding, createWelcome, newId } from "@/lib/form-schema/factory";
import { pruneLogic } from "@/lib/form-schema/logic";
import type { TrackingConfig } from "@/lib/tracking/settings";

/** Documento editável: tudo que é persistido no Supabase. */
export type EditorDoc = { title: string; schema: FormSchema; design: DesignSettings; tracking: TrackingConfig };

export type EditorPanel = "element" | "logic" | "design" | "tracking";

const HISTORY_LIMIT = 100;
/** Alterações com a mesma chave dentro deste intervalo viram um único passo de desfazer. */
const COALESCE_MS = 1000;

export type EditorState = {
  doc: EditorDoc;
  past: EditorDoc[];
  future: EditorDoc[];
  lastCommit: { key: string | null; at: number };
  selectedId: string | null;
  panel: EditorPanel;

  commit: (mutate: (draft: EditorDoc) => void, coalesceKey?: string) => void;
  undo: () => void;
  redo: () => void;

  select: (id: string | null, panel?: EditorPanel) => void;
  setPanel: (panel: EditorPanel) => void;

  setTitle: (title: string) => void;
  addBlock: (type: BlockType, afterId?: string | null) => string;
  updateBlock: (id: string, mutate: (block: Block) => Block | void, coalesceKey?: string) => void;
  removeBlock: (id: string) => void;
  duplicateBlock: (id: string) => string | null;
  moveBlock: (activeId: string, overId: string) => void;

  enableWelcome: () => string;
  updateWelcome: (patch: Partial<WelcomeScreen>, coalesceKey?: string) => void;
  removeWelcome: () => void;
  addEnding: () => string;
  updateEnding: (id: string, patch: Partial<EndingScreen>, coalesceKey?: string) => void;
  removeEnding: (id: string) => void;
  duplicateEnding: (id: string) => string | null;

  updateDesign: (patch: Partial<DesignSettings>, coalesceKey?: string) => void;
  updateTracking: (patch: Partial<TrackingConfig>, coalesceKey?: string) => void;

  addRule: (rule: LogicRule) => void;
  updateRule: (ruleId: string, mutate: (rule: LogicRule) => LogicRule | void, coalesceKey?: string) => void;
  removeRule: (ruleId: string) => void;
  moveRule: (ruleId: string, direction: -1 | 1) => void;
};

function existsIn(doc: EditorDoc, id: string | null): boolean {
  if (!id) return false;
  return (
    doc.schema.welcome?.id === id || doc.schema.blocks.some((b) => b.id === id) || doc.schema.endings.some((e) => e.id === id)
  );
}

export function createEditorStore(initial: EditorDoc, options: { now?: () => number } = {}) {
  const now = options.now ?? (() => Date.now());

  return createStore<EditorState>()((set, get) => ({
    doc: initial,
    past: [],
    future: [],
    lastCommit: { key: null, at: 0 },
    selectedId: initial.schema.blocks[0]?.id ?? initial.schema.welcome?.id ?? null,
    panel: "element",

    commit(mutate, coalesceKey) {
      const { doc, past, lastCommit } = get();
      const draft = structuredClone(doc);
      mutate(draft);
      const t = now();
      const coalesce = coalesceKey !== undefined && coalesceKey === lastCommit.key && t - lastCommit.at < COALESCE_MS;
      set({
        doc: draft,
        past: coalesce ? past : [...past, doc].slice(-HISTORY_LIMIT),
        future: [],
        lastCommit: { key: coalesceKey ?? null, at: t },
      });
    },

    undo() {
      const { past, doc, future, selectedId } = get();
      const previous = past.at(-1);
      if (!previous) return;
      set({
        doc: previous,
        past: past.slice(0, -1),
        future: [doc, ...future],
        lastCommit: { key: null, at: 0 },
        selectedId: existsIn(previous, selectedId) ? selectedId : (previous.schema.blocks[0]?.id ?? null),
      });
    },

    redo() {
      const { past, doc, future, selectedId } = get();
      const next = future[0];
      if (!next) return;
      set({
        doc: next,
        past: [...past, doc],
        future: future.slice(1),
        lastCommit: { key: null, at: 0 },
        selectedId: existsIn(next, selectedId) ? selectedId : (next.schema.blocks[0]?.id ?? null),
      });
    },

    select(id, panel) {
      set((s) => ({ selectedId: id, panel: panel ?? (s.panel === "design" || s.panel === "tracking" ? "element" : s.panel) }));
    },
    setPanel(panel) {
      set({ panel });
    },

    setTitle(title) {
      get().commit((d) => {
        d.title = title;
      }, "title");
    },

    addBlock(type, afterId) {
      const block = createBlock(type);
      get().commit((d) => {
        const anchor = afterId ?? get().selectedId;
        const index = d.schema.blocks.findIndex((b) => b.id === anchor);
        if (index >= 0) d.schema.blocks.splice(index + 1, 0, block);
        else if (anchor && anchor === d.schema.welcome?.id) d.schema.blocks.unshift(block);
        else d.schema.blocks.push(block);
      });
      set({ selectedId: block.id, panel: "element" });
      return block.id;
    },

    updateBlock(id, mutate, coalesceKey) {
      get().commit((d) => {
        const index = d.schema.blocks.findIndex((b) => b.id === id);
        if (index < 0) return;
        const result = mutate(d.schema.blocks[index]);
        if (result) d.schema.blocks[index] = result;
        // Mudanças de alternativas podem invalidar valores usados em condições: nada a podar aqui,
        // a validação de publicação aponta condições incompletas.
      }, coalesceKey ? `block:${id}:${coalesceKey}` : undefined);
    },

    removeBlock(id) {
      const { doc, selectedId } = get();
      const index = doc.schema.blocks.findIndex((b) => b.id === id);
      if (index < 0) return;
      get().commit((d) => {
        d.schema.blocks.splice(index, 1);
        d.schema.logic = pruneLogic(d.schema);
        d.tracking.contactBlockIds = d.tracking.contactBlockIds.filter((b) => b !== id);
      });
      if (selectedId === id) {
        const blocks = get().doc.schema.blocks;
        set({ selectedId: blocks[Math.min(index, blocks.length - 1)]?.id ?? get().doc.schema.welcome?.id ?? null });
      }
    },

    duplicateBlock(id) {
      const source = get().doc.schema.blocks.find((b) => b.id === id);
      if (!source) return null;
      const copy = cloneBlock(source);
      get().commit((d) => {
        const index = d.schema.blocks.findIndex((b) => b.id === id);
        d.schema.blocks.splice(index + 1, 0, copy);
      });
      set({ selectedId: copy.id });
      return copy.id;
    },

    moveBlock(activeId, overId) {
      if (activeId === overId) return;
      const blocks = get().doc.schema.blocks;
      const from = blocks.findIndex((b) => b.id === activeId);
      const to = blocks.findIndex((b) => b.id === overId);
      if (from < 0 || to < 0) return;
      get().commit((d) => {
        const [moved] = d.schema.blocks.splice(from, 1);
        d.schema.blocks.splice(to, 0, moved);
      });
    },

    enableWelcome() {
      const existing = get().doc.schema.welcome;
      if (existing) {
        set({ selectedId: existing.id, panel: "element" });
        return existing.id;
      }
      const welcome = createWelcome();
      get().commit((d) => {
        d.schema.welcome = welcome;
      });
      set({ selectedId: welcome.id, panel: "element" });
      return welcome.id;
    },

    updateWelcome(patch, coalesceKey) {
      get().commit((d) => {
        if (d.schema.welcome) d.schema.welcome = { ...d.schema.welcome, ...patch };
      }, coalesceKey ? `welcome:${coalesceKey}` : undefined);
    },

    removeWelcome() {
      const id = get().doc.schema.welcome?.id;
      get().commit((d) => {
        d.schema.welcome = null;
      });
      if (get().selectedId === id) set({ selectedId: get().doc.schema.blocks[0]?.id ?? null });
    },

    addEnding() {
      const ending = createEnding();
      get().commit((d) => {
        d.schema.endings.push(ending);
      });
      set({ selectedId: ending.id, panel: "element" });
      return ending.id;
    },

    updateEnding(id, patch, coalesceKey) {
      get().commit((d) => {
        const index = d.schema.endings.findIndex((e) => e.id === id);
        if (index >= 0) d.schema.endings[index] = { ...d.schema.endings[index], ...patch };
      }, coalesceKey ? `ending:${id}:${coalesceKey}` : undefined);
    },

    removeEnding(id) {
      const index = get().doc.schema.endings.findIndex((e) => e.id === id);
      if (index < 0) return;
      get().commit((d) => {
        d.schema.endings.splice(index, 1);
        d.schema.logic = pruneLogic(d.schema);
      });
      if (get().selectedId === id) {
        const endings = get().doc.schema.endings;
        set({ selectedId: endings[Math.max(0, index - 1)]?.id ?? get().doc.schema.blocks.at(-1)?.id ?? null });
      }
    },

    duplicateEnding(id) {
      const source = get().doc.schema.endings.find((e) => e.id === id);
      if (!source) return null;
      const copy = { ...structuredClone(source), id: newId("end") };
      get().commit((d) => {
        const index = d.schema.endings.findIndex((e) => e.id === id);
        d.schema.endings.splice(index + 1, 0, copy);
      });
      set({ selectedId: copy.id });
      return copy.id;
    },

    updateDesign(patch, coalesceKey) {
      get().commit((d) => {
        d.design = { ...d.design, ...patch };
      }, coalesceKey ? `design:${coalesceKey}` : undefined);
    },

    updateTracking(patch, coalesceKey) {
      get().commit((d) => {
        d.tracking = { ...d.tracking, ...patch };
      }, coalesceKey ? `tracking:${coalesceKey}` : undefined);
    },

    addRule(rule) {
      get().commit((d) => {
        d.schema.logic.push(rule);
      });
    },

    updateRule(ruleId, mutate, coalesceKey) {
      get().commit((d) => {
        const index = d.schema.logic.findIndex((r) => r.id === ruleId);
        if (index < 0) return;
        const result = mutate(d.schema.logic[index]);
        if (result) d.schema.logic[index] = result;
      }, coalesceKey ? `rule:${ruleId}:${coalesceKey}` : undefined);
    },

    removeRule(ruleId) {
      get().commit((d) => {
        d.schema.logic = d.schema.logic.filter((r) => r.id !== ruleId);
      });
    },

    moveRule(ruleId, direction) {
      get().commit((d) => {
        const rule = d.schema.logic.find((r) => r.id === ruleId);
        if (!rule) return;
        // Reordena apenas entre as regras do mesmo bloco (a ordem define a prioridade).
        const siblings = d.schema.logic.map((r, i) => ({ r, i })).filter(({ r }) => r.from === rule.from);
        const pos = siblings.findIndex(({ r }) => r.id === ruleId);
        const swap = siblings[pos + direction];
        if (!swap) return;
        const a = siblings[pos].i;
        const b = swap.i;
        [d.schema.logic[a], d.schema.logic[b]] = [d.schema.logic[b], d.schema.logic[a]];
      });
    },
  }));
}

export type EditorStore = ReturnType<typeof createEditorStore>;

/* ------------------------------------------------------------- Seletores */

export type SelectedItem =
  | { kind: "welcome"; item: WelcomeScreen }
  | { kind: "block"; item: Block; index: number }
  | { kind: "ending"; item: EndingScreen; index: number }
  | null;

export function selectSelected(state: Pick<EditorState, "doc" | "selectedId">): SelectedItem {
  const { schema } = state.doc;
  const id = state.selectedId;
  if (!id) return null;
  if (schema.welcome?.id === id) return { kind: "welcome", item: schema.welcome };
  const index = schema.blocks.findIndex((b) => b.id === id);
  if (index >= 0) return { kind: "block", item: schema.blocks[index], index };
  const endingIndex = schema.endings.findIndex((e) => e.id === id);
  if (endingIndex >= 0) return { kind: "ending", item: schema.endings[endingIndex], index: endingIndex };
  return null;
}
