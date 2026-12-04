import { describe, expect, it } from "vitest";
import { formSchemaSchema, type FormSchema } from "@/lib/form-schema/schema";
import { computePath, evaluateCondition, getNextStep, pruneLogic } from "@/lib/form-schema/logic";
import { getPublishIssues } from "@/lib/form-schema/publish";
import { validateAnswers } from "@/lib/form-schema/answers";

const schema: FormSchema = formSchemaSchema.parse({
  schemaVersion: 1,
  blocks: [
    {
      id: "plan",
      type: "multiple_choice",
      title: "Plano",
      required: true,
      properties: { choices: [{ id: "basic", label: "Básico" }, { id: "pro", label: "Pro" }] },
    },
    { id: "company", type: "short_text", title: "Empresa", required: true, properties: {} },
    { id: "budget", type: "number", title: "Orçamento", required: true, properties: {} },
    { id: "big", type: "long_text", title: "Detalhes", required: true, properties: {} },
    { id: "email", type: "email", title: "E-mail", required: true, properties: {} },
  ],
  endings: [
    { id: "end_ok", title: "Obrigado" },
    { id: "end_low", title: "Sem orçamento" },
  ],
  logic: [
    {
      id: "r1",
      from: "plan",
      conditions: { combinator: "and", items: [{ blockId: "plan", operator: "equals", value: "basic" }] },
      action: { type: "jump_to_block", to: "email" },
    },
    {
      id: "r2",
      from: "budget",
      conditions: { combinator: "and", items: [{ blockId: "budget", operator: "less_than", value: 1000 }] },
      action: { type: "jump_to_ending", to: "end_low" },
    },
    {
      id: "r3",
      from: "budget",
      conditions: { combinator: "and", items: [{ blockId: "budget", operator: "greater_or_equal", value: 50000 }] },
      action: { type: "jump_to_block", to: "big" },
    },
    { id: "r4", from: "budget", conditions: { combinator: "and", items: [] }, action: { type: "jump_to_block", to: "email" } },
  ],
});

describe("motor de lógica", () => {
  it("SE resposta = alternativa ENTÃO pula para a pergunta", () => {
    expect(getNextStep(schema, "plan", { plan: "basic" })).toEqual({ kind: "block", blockId: "email" });
    expect(getNextStep(schema, "plan", { plan: "pro" })).toEqual({ kind: "block", blockId: "company" });
  });

  it("condições numéricas com encerramento e regra 'em todos os outros casos'", () => {
    expect(getNextStep(schema, "budget", { budget: 500 })).toEqual({ kind: "ending", endingId: "end_low" });
    expect(getNextStep(schema, "budget", { budget: 80000 })).toEqual({ kind: "block", blockId: "big" });
    expect(getNextStep(schema, "budget", { budget: 5000 })).toEqual({ kind: "block", blockId: "email" });
  });

  it("caminhos diferentes de preenchimento", () => {
    expect(computePath(schema, { plan: "basic" })).toEqual({ blockIds: ["plan", "email"], endingId: "end_ok" });
    expect(computePath(schema, { plan: "pro", budget: 100 })).toEqual({ blockIds: ["plan", "company", "budget"], endingId: "end_low" });
    expect(computePath(schema, { plan: "pro", budget: 90000 }).blockIds).toEqual(["plan", "company", "budget", "big", "email"]);
  });

  it("condições de texto ignoram maiúsculas e espaços", () => {
    const block = schema.blocks[1];
    const c = (operator: "contains" | "starts_with" | "ends_with" | "equals", value: string) =>
      evaluateCondition({ blockId: "company", operator, value }, block, { company: "  Acme Brasil " });
    expect(c("contains", "brasil")).toBe(true);
    expect(c("starts_with", "ACME")).toBe(true);
    expect(c("ends_with", "brasil")).toBe(true);
    expect(c("equals", "acme brasil")).toBe(true);
    expect(c("equals", "acme")).toBe(false);
  });

  it("is_answered / respostas vazias", () => {
    expect(evaluateCondition({ blockId: "x", operator: "is_answered" }, undefined, { x: "" })).toBe(false);
    expect(evaluateCondition({ blockId: "x", operator: "is_not_answered" }, undefined, {})).toBe(true);
    expect(evaluateCondition({ blockId: "x", operator: "not_equals", value: "a" }, undefined, {})).toBe(true);
  });

  it("ignora saltos para trás (evita ciclos)", () => {
    const looping = formSchemaSchema.parse({
      ...schema,
      logic: [{ id: "back", from: "budget", conditions: { combinator: "and", items: [] }, action: { type: "jump_to_block", to: "plan" } }],
    });
    expect(getNextStep(looping, "budget", {})).toEqual({ kind: "block", blockId: "big" });
    expect(getPublishIssues(looping).some((i) => i.message.includes("posterior"))).toBe(true);
  });

  it("pruneLogic descarta regras condicionais que perderam todas as condições", () => {
    const pruned = pruneLogic({ ...schema, blocks: schema.blocks.filter((b) => b.id !== "plan") });
    expect(pruned.map((r) => r.id)).toEqual(["r2", "r3", "r4"]);
  });
});

describe("validação com lógica", () => {
  it("exige apenas obrigatórias do caminho percorrido", () => {
    const r = validateAnswers(schema, { plan: "basic", email: "a@b.com" }, { complete: true });
    expect(r.ok).toBe(true);
    const r2 = validateAnswers(schema, { plan: "pro", email: "a@b.com" }, { complete: true });
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(Object.keys(r2.errors)).toEqual(["company", "budget"]);
  });

  it("valida arquivos pelo prefixo da sessão", () => {
    const s = formSchemaSchema.parse({
      schemaVersion: 1,
      blocks: [{ id: "f", type: "file_upload", title: "CV", properties: { accept: ["pdf"], maxSizeMb: 2, maxFiles: 1 } }],
    });
    const file = { path: "form1/sess1/f/abc-cv.pdf", name: "cv.pdf", size: 1000, type: "application/pdf" };
    expect(validateAnswers(s, { f: [file] }, { complete: true, filePathPrefix: "form1/sess1/" }).ok).toBe(true);
    expect(validateAnswers(s, { f: [file] }, { complete: true, filePathPrefix: "form1/OUTRA/" }).ok).toBe(false);
    expect(validateAnswers(s, { f: [{ ...file, type: "image/png" }] }, { complete: true }).ok).toBe(false);
    expect(validateAnswers(s, { f: [{ ...file, size: 3 * 1024 * 1024 }] }, { complete: true }).ok).toBe(false);
  });
});

describe("pendências de publicação", () => {
  it("aponta perguntas sem título e alternativas vazias", () => {
    const s = formSchemaSchema.parse({
      schemaVersion: 1,
      blocks: [
        { id: "a", type: "short_text", title: "", properties: {} },
        { id: "b", type: "dropdown", title: "X", properties: { choices: [{ id: "1", label: "" }] } },
      ],
    });
    const messages = getPublishIssues(s).map((i) => i.target);
    expect(messages).toEqual(["a", "b"]);
    expect(getPublishIssues({ ...s, blocks: [] })[0].message).toMatch(/ao menos uma/);
  });
});
