import { describe, expect, it } from "vitest";
import { emptyFormSchema, formSchemaSchema, parseFormSchema } from "@/lib/form-schema/schema";
import { formatAnswer, validateAnswers } from "@/lib/form-schema/answers";
import { TEMPLATES } from "@/lib/templates";
import type { FormSchema } from "@/lib/form-schema/schema";

const schema: FormSchema = formSchemaSchema.parse({
  schemaVersion: 1,
  blocks: [
    { id: "name", type: "short_text", title: "Nome", required: true, properties: {} },
    { id: "email", type: "email", title: "E-mail", required: true, properties: {} },
    {
      id: "plan",
      type: "multiple_choice",
      title: "Plano",
      required: false,
      properties: { choices: [{ id: "a", label: "Básico" }, { id: "b", label: "Pro" }] },
    },
    {
      id: "tags",
      type: "checkboxes",
      title: "Tags",
      required: false,
      properties: { choices: [{ id: "x", label: "X" }, { id: "y", label: "Y" }], maxSelections: 1 },
    },
    { id: "score", type: "rating", title: "Nota", required: false, properties: { steps: 5 } },
    { id: "nps", type: "opinion_scale", title: "NPS", required: false, properties: { from: 0, to: 10 } },
    { id: "ok", type: "yes_no", title: "OK?", required: false, properties: {} },
  ],
});

describe("formSchemaSchema", () => {
  it("aceita o schema vazio padrão", () => {
    expect(formSchemaSchema.safeParse(emptyFormSchema()).success).toBe(true);
  });

  it("todos os modelos do sistema são válidos", () => {
    for (const t of TEMPLATES) {
      const result = formSchemaSchema.safeParse(t.schema);
      expect(result.success, `modelo ${t.id}`).toBe(true);
    }
  });

  it("rejeita IDs de bloco duplicados", () => {
    const result = formSchemaSchema.safeParse({
      schemaVersion: 1,
      blocks: [
        { id: "a", type: "short_text", title: "A", properties: {} },
        { id: "a", type: "email", title: "B", properties: {} },
      ],
    });
    expect(result.success).toBe(false);
  });

  it("rejeita regra de lógica com destino inexistente", () => {
    const result = formSchemaSchema.safeParse({
      schemaVersion: 1,
      blocks: [{ id: "a", type: "yes_no", title: "A", properties: {} }],
      logic: [
        {
          id: "r1",
          from: "a",
          conditions: { combinator: "and", items: [{ blockId: "a", operator: "equals", value: true }] },
          action: { type: "jump_to_block", to: "zzz" },
        },
      ],
    });
    expect(result.success).toBe(false);
  });

  it("parseFormSchema retorna null para JSON inválido", () => {
    expect(parseFormSchema({})).toBeNull();
    expect(parseFormSchema(null)).toBeNull();
  });
});

describe("validateAnswers", () => {
  it("aceita respostas válidas e normaliza", () => {
    const r = validateAnswers(
      schema,
      { name: "  Ana ", email: "ANA@Mail.com", plan: "b", tags: ["x"], score: 4, nps: 9, ok: true },
      { complete: true },
    );
    expect(r).toEqual({
      ok: true,
      answers: { name: "Ana", email: "ana@mail.com", plan: "b", tags: ["x"], score: 4, nps: 9, ok: true },
    });
  });

  it("exige campos obrigatórios em respostas completas", () => {
    const r = validateAnswers(schema, { name: "Ana" }, { complete: true });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.email).toBe("Resposta obrigatória");
  });

  it("não exige obrigatórios em respostas parciais", () => {
    expect(validateAnswers(schema, { name: "Ana" }, { complete: false }).ok).toBe(true);
  });

  it("rejeita chaves desconhecidas e valores fora das opções", () => {
    const r = validateAnswers(schema, { name: "A", email: "a@b.co", hacker: "x", plan: "zzz", score: 9, tags: ["x", "y"] }, { complete: true });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(Object.keys(r.errors).sort()).toEqual(["hacker", "plan", "score", "tags"]);
    }
  });

  it("rejeita formato raiz inválido", () => {
    expect(validateAnswers(schema, ["a"], { complete: false }).ok).toBe(false);
  });
});

describe("formatAnswer", () => {
  it("usa os rótulos das opções", () => {
    expect(formatAnswer(schema.blocks[2], "b")).toBe("Pro");
    expect(formatAnswer(schema.blocks[3], ["x", "y"])).toBe("X, Y");
    expect(formatAnswer(schema.blocks[6], false)).toBe("Não");
    expect(formatAnswer(undefined, undefined)).toBe("—");
  });
});
