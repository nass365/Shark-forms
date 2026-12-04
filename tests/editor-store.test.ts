import { describe, expect, it } from "vitest";
import { createEditorStore, selectSelected, type EditorDoc } from "@/features/editor/store";
import { defaultDesignSettings, emptyFormSchema, formSchemaSchema } from "@/lib/form-schema/schema";
import { createRule } from "@/lib/form-schema/factory";
import { toTrackingConfig } from "@/lib/tracking/settings";

function setup() {
  let t = 0;
  const doc: EditorDoc = { title: "Teste", schema: emptyFormSchema(), design: defaultDesignSettings(), tracking: toTrackingConfig(null, {}) };
  const store = createEditorStore(doc, { now: () => t });
  return { store, tick: (ms: number) => (t += ms) };
}

const blocks = (s: ReturnType<typeof setup>["store"]) => s.getState().doc.schema.blocks;

describe("editor store — criação", () => {
  it("adiciona blocos após o selecionado e seleciona o novo", () => {
    const { store } = setup();
    const a = store.getState().addBlock("short_text");
    const b = store.getState().addBlock("email");
    store.getState().select(a);
    const c = store.getState().addBlock("yes_no");
    expect(blocks(store).map((x) => x.id)).toEqual([a, c, b]);
    expect(store.getState().selectedId).toBe(c);
  });

  it("todos os tipos da biblioteca geram schema válido", () => {
    const { store } = setup();
    const types = [
      "short_text", "long_text", "name", "email", "phone", "number", "date", "multiple_choice",
      "checkboxes", "dropdown", "rating", "opinion_scale", "yes_no", "file_upload", "url",
    ] as const;
    types.forEach((t) => store.getState().addBlock(t));
    store.getState().enableWelcome();
    store.getState().addEnding();
    const result = formSchemaSchema.safeParse(store.getState().doc.schema);
    expect(result.success).toBe(true);
    expect(blocks(store)).toHaveLength(types.length);
  });
});

describe("editor store — edição", () => {
  it("edita título, obrigatoriedade e alternativas", () => {
    const { store } = setup();
    const id = store.getState().addBlock("multiple_choice");
    store.getState().updateBlock(id, (b) => {
      b.title = "Plano?";
      b.required = true;
      if (b.type === "multiple_choice") b.properties.choices.push({ id: "opt_x", label: "Pro" });
    });
    const block = blocks(store)[0];
    expect(block.title).toBe("Plano?");
    expect(block.required).toBe(true);
    expect(block.type === "multiple_choice" && block.properties.choices.map((c) => c.label)).toEqual(["Opção 1", "Opção 2", "Pro"]);
  });

  it("não altera o documento anterior (imutável)", () => {
    const { store } = setup();
    const id = store.getState().addBlock("short_text");
    const before = store.getState().doc;
    store.getState().updateBlock(id, (b) => {
      b.title = "Novo";
    });
    expect(before.schema.blocks[0].title).toBe("");
    expect(store.getState().doc).not.toBe(before);
  });
});

describe("editor store — exclusão e duplicação", () => {
  it("exclui, seleciona o vizinho e remove a lógica que dependia do bloco", () => {
    const { store } = setup();
    const a = store.getState().addBlock("yes_no");
    const b = store.getState().addBlock("short_text");
    const c = store.getState().addBlock("email");
    store.getState().addRule(createRule(a, a, { type: "jump_to_block", to: c }));
    store.getState().addRule(createRule(a, a, { type: "jump_to_block", to: b }));
    store.getState().select(b);
    store.getState().removeBlock(b);
    expect(blocks(store).map((x) => x.id)).toEqual([a, c]);
    expect(store.getState().selectedId).toBe(c);
    expect(store.getState().doc.schema.logic.map((r) => r.action.to)).toEqual([c]);
    store.getState().removeBlock(a);
    expect(store.getState().doc.schema.logic).toEqual([]);
  });

  it("duplica com novos IDs, inclusive das alternativas", () => {
    const { store } = setup();
    const a = store.getState().addBlock("checkboxes");
    const copy = store.getState().duplicateBlock(a)!;
    const [orig, dup] = blocks(store);
    expect(dup.id).toBe(copy);
    expect(dup.id).not.toBe(orig.id);
    if (orig.type === "checkboxes" && dup.type === "checkboxes") {
      expect(dup.properties.choices.map((c) => c.label)).toEqual(orig.properties.choices.map((c) => c.label));
      expect(dup.properties.choices[0].id).not.toBe(orig.properties.choices[0].id);
    }
    expect(formSchemaSchema.safeParse(store.getState().doc.schema).success).toBe(true);
  });

  it("remove encerramento e regras que apontavam para ele", () => {
    const { store } = setup();
    const a = store.getState().addBlock("yes_no");
    const end = store.getState().addEnding();
    store.getState().addRule(createRule(a, a, { type: "jump_to_ending", to: end }));
    store.getState().removeEnding(end);
    expect(store.getState().doc.schema.endings).toEqual([]);
    expect(store.getState().doc.schema.logic).toEqual([]);
  });
});

describe("editor store — reordenação", () => {
  it("move blocos para cima e para baixo", () => {
    const { store } = setup();
    const a = store.getState().addBlock("short_text");
    const b = store.getState().addBlock("email");
    const c = store.getState().addBlock("phone");
    store.getState().moveBlock(c, a);
    expect(blocks(store).map((x) => x.id)).toEqual([c, a, b]);
    store.getState().moveBlock(c, b);
    expect(blocks(store).map((x) => x.id)).toEqual([a, b, c]);
    store.getState().moveBlock(a, a);
    expect(blocks(store).map((x) => x.id)).toEqual([a, b, c]);
  });

  it("reordena regras apenas entre as do mesmo bloco", () => {
    const { store } = setup();
    const a = store.getState().addBlock("yes_no");
    const b = store.getState().addBlock("short_text");
    const c = store.getState().addBlock("email");
    const r1 = createRule(a, a, { type: "jump_to_block", to: b });
    const r2 = createRule(b, b, { type: "jump_to_block", to: c });
    const r3 = createRule(a, a, { type: "jump_to_block", to: c });
    [r1, r2, r3].forEach((r) => store.getState().addRule(r));
    store.getState().moveRule(r3.id, -1);
    expect(store.getState().doc.schema.logic.map((r) => r.id)).toEqual([r3.id, r2.id, r1.id]);
  });
});

describe("editor store — desfazer/refazer", () => {
  it("desfaz e refaz criação, edição, exclusão e reordenação", () => {
    const { store, tick } = setup();
    const a = store.getState().addBlock("short_text");
    tick(2000);
    const b = store.getState().addBlock("email");
    tick(2000);
    store.getState().moveBlock(b, a);
    tick(2000);
    store.getState().removeBlock(a);
    expect(blocks(store).map((x) => x.id)).toEqual([b]);

    store.getState().undo();
    expect(blocks(store).map((x) => x.id)).toEqual([b, a]);
    store.getState().undo();
    expect(blocks(store).map((x) => x.id)).toEqual([a, b]);
    store.getState().undo();
    expect(blocks(store).map((x) => x.id)).toEqual([a]);
    store.getState().redo();
    store.getState().redo();
    expect(blocks(store).map((x) => x.id)).toEqual([b, a]);
  });

  it("agrupa digitação contínua em um único passo", () => {
    const { store, tick } = setup();
    const a = store.getState().addBlock("short_text");
    for (const title of ["O", "Ol", "Olá"]) {
      tick(200);
      store.getState().updateBlock(a, (b) => void (b.title = title), "title");
    }
    expect(blocks(store)[0].title).toBe("Olá");
    store.getState().undo();
    expect(blocks(store)[0].title).toBe("");
    tick(5000);
    store.getState().updateBlock(a, (b) => void (b.title = "X"), "title");
    tick(5000);
    store.getState().updateBlock(a, (b) => void (b.title = "XY"), "title");
    store.getState().undo();
    expect(blocks(store)[0].title).toBe("X");
  });

  it("nova alteração após desfazer limpa o refazer", () => {
    const { store } = setup();
    store.getState().addBlock("short_text");
    store.getState().undo();
    store.getState().addBlock("email");
    expect(store.getState().future).toHaveLength(0);
    store.getState().redo();
    expect(blocks(store).map((b) => b.type)).toEqual(["email"]);
  });

  it("limpa a seleção de um item que deixou de existir após desfazer", () => {
    const { store } = setup();
    const a = store.getState().addBlock("short_text");
    expect(store.getState().selectedId).toBe(a);
    store.getState().undo();
    expect(store.getState().selectedId).toBeNull();
  });
});

describe("selectSelected", () => {
  it("resolve boas-vindas, pergunta e encerramento", () => {
    const { store } = setup();
    const w = store.getState().enableWelcome();
    expect(selectSelected(store.getState())?.kind).toBe("welcome");
    store.getState().addBlock("email");
    expect(selectSelected(store.getState())?.kind).toBe("block");
    const e = store.getState().addEnding();
    expect(selectSelected(store.getState())).toMatchObject({ kind: "ending", index: 0 });
    expect(e).toBeTruthy();
    expect(w).toBeTruthy();
  });
});
