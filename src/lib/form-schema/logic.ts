import type { Block, BlockType, Condition, ConditionOperator, FormSchema, LogicRule } from "./schema";

/** Respostas indexadas por ID do bloco (formato do renderizador e do banco). */
export type AnswerMap = Record<string, unknown>;

export type NextStep = { kind: "block"; blockId: string } | { kind: "ending"; endingId: string | null };

/* ------------------------------------------------------------- Operadores */

export const OPERATOR_LABELS: Record<ConditionOperator, string> = {
  equals: "é igual a",
  not_equals: "é diferente de",
  contains: "contém",
  not_contains: "não contém",
  starts_with: "começa com",
  ends_with: "termina com",
  greater_than: "é maior que",
  greater_or_equal: "é maior ou igual a",
  less_than: "é menor que",
  less_or_equal: "é menor ou igual a",
  is_answered: "foi respondida",
  is_not_answered: "não foi respondida",
};

const TEXT_OPS: ConditionOperator[] = [
  "equals",
  "not_equals",
  "contains",
  "not_contains",
  "starts_with",
  "ends_with",
  "is_answered",
  "is_not_answered",
];
const NUMBER_OPS: ConditionOperator[] = [
  "equals",
  "not_equals",
  "greater_than",
  "greater_or_equal",
  "less_than",
  "less_or_equal",
  "is_answered",
  "is_not_answered",
];
const CHOICE_OPS: ConditionOperator[] = ["equals", "not_equals", "is_answered", "is_not_answered"];
const MULTI_OPS: ConditionOperator[] = ["contains", "not_contains", "is_answered", "is_not_answered"];
const PRESENCE_OPS: ConditionOperator[] = ["is_answered", "is_not_answered"];

/** Operadores que fazem sentido para cada tipo de pergunta. */
export function operatorsFor(type: BlockType): ConditionOperator[] {
  switch (type) {
    case "number":
    case "rating":
    case "opinion_scale":
      return NUMBER_OPS;
    case "multiple_choice":
    case "dropdown":
      return CHOICE_OPS;
    case "checkboxes":
      return MULTI_OPS;
    case "yes_no":
      return ["equals", "is_answered", "is_not_answered"];
    case "date":
      return ["equals", "not_equals", "greater_than", "less_than", "is_answered", "is_not_answered"];
    case "file_upload":
    case "statement":
      return PRESENCE_OPS;
    default:
      return TEXT_OPS;
  }
}

export function operatorNeedsValue(op: ConditionOperator): boolean {
  return op !== "is_answered" && op !== "is_not_answered";
}

/* ------------------------------------------------------------- Avaliação */

function isEmptyAnswer(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === "string" && value.trim() === "") ||
    (Array.isArray(value) && value.length === 0)
  );
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value.replace(",", "."));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

const norm = (v: unknown) => String(v ?? "").trim().toLocaleLowerCase("pt-BR");

export function evaluateCondition(condition: Condition, block: Block | undefined, answers: AnswerMap): boolean {
  const answer = answers[condition.blockId];
  const empty = isEmptyAnswer(answer);
  const op = condition.operator;

  if (op === "is_answered") return !empty;
  if (op === "is_not_answered") return empty;
  if (condition.value === undefined || condition.value === "") return false;

  // Sem resposta: apenas as negações são verdadeiras.
  if (empty) return op === "not_equals" || op === "not_contains";

  const type = block?.type;

  if (Array.isArray(answer)) {
    const values = answer.map((v) => (typeof v === "object" && v && "path" in v ? (v as { path: string }).path : String(v)));
    const has = values.includes(String(condition.value));
    if (op === "equals" || op === "contains") return has;
    if (op === "not_equals" || op === "not_contains") return !has;
    return false;
  }

  if (type === "yes_no" || typeof answer === "boolean") {
    const expected = condition.value === true || condition.value === "true";
    if (op === "equals") return answer === expected;
    if (op === "not_equals") return answer !== expected;
    return false;
  }

  if (type === "number" || type === "rating" || type === "opinion_scale" || typeof answer === "number") {
    const a = toNumber(answer);
    const b = toNumber(condition.value);
    if (a === null || b === null) return false;
    switch (op) {
      case "equals":
        return a === b;
      case "not_equals":
        return a !== b;
      case "greater_than":
        return a > b;
      case "greater_or_equal":
        return a >= b;
      case "less_than":
        return a < b;
      case "less_or_equal":
        return a <= b;
      default:
        return false;
    }
  }

  if (type === "date") {
    const a = String(answer);
    const b = String(condition.value);
    if (op === "equals") return a === b;
    if (op === "not_equals") return a !== b;
    if (op === "greater_than") return a > b;
    if (op === "less_than") return a < b;
    return false;
  }

  // Escolha única / dropdown comparam o ID da alternativa; texto compara sem caixa.
  const exact = type === "multiple_choice" || type === "dropdown";
  const a = exact ? String(answer) : norm(answer);
  const b = exact ? String(condition.value) : norm(condition.value);
  switch (op) {
    case "equals":
      return a === b;
    case "not_equals":
      return a !== b;
    case "contains":
      return a.includes(b);
    case "not_contains":
      return !a.includes(b);
    case "starts_with":
      return a.startsWith(b);
    case "ends_with":
      return a.endsWith(b);
    default:
      return false;
  }
}

export function ruleMatches(rule: LogicRule, blocks: Map<string, Block>, answers: AnswerMap): boolean {
  const items = rule.conditions.items;
  if (items.length === 0) return true;
  const results = items.map((c) => evaluateCondition(c, blocks.get(c.blockId), answers));
  return rule.conditions.combinator === "and" ? results.every(Boolean) : results.some(Boolean);
}

/* ------------------------------------------------------------- Navegação */

/**
 * Próximo passo ao sair de `fromBlockId`. Saltos só são aceitos para frente,
 * o que impede ciclos; um salto inválido é ignorado e o fluxo segue linear.
 */
export function getNextStep(schema: FormSchema, fromBlockId: string, answers: AnswerMap): NextStep {
  const index = schema.blocks.findIndex((b) => b.id === fromBlockId);
  const blocks = new Map(schema.blocks.map((b) => [b.id, b]));
  const endingIds = new Set(schema.endings.map((e) => e.id));

  for (const rule of schema.logic) {
    if (rule.from !== fromBlockId) continue;
    if (!ruleMatches(rule, blocks, answers)) continue;
    if (rule.action.type === "jump_to_ending") {
      if (endingIds.has(rule.action.to)) return { kind: "ending", endingId: rule.action.to };
      continue;
    }
    const target = schema.blocks.findIndex((b) => b.id === rule.action.to);
    if (target > index) return { kind: "block", blockId: rule.action.to };
  }

  const next = schema.blocks[index + 1];
  if (index >= 0 && next) return { kind: "block", blockId: next.id };
  return { kind: "ending", endingId: schema.endings[0]?.id ?? null };
}

export function getFirstStep(schema: FormSchema): NextStep {
  const first = schema.blocks[0];
  return first ? { kind: "block", blockId: first.id } : { kind: "ending", endingId: schema.endings[0]?.id ?? null };
}

/** Caminho percorrido com as respostas atuais (usado na validação do servidor). */
export function computePath(schema: FormSchema, answers: AnswerMap): { blockIds: string[]; endingId: string | null } {
  const blockIds: string[] = [];
  const visited = new Set<string>();
  let step = getFirstStep(schema);
  while (step.kind === "block" && !visited.has(step.blockId)) {
    visited.add(step.blockId);
    blockIds.push(step.blockId);
    step = getNextStep(schema, step.blockId, answers);
  }
  return { blockIds, endingId: step.kind === "ending" ? step.endingId : null };
}

/** Progresso estimado (0–1) para a barra de progresso. */
export function estimateProgress(schema: FormSchema, history: string[], currentBlockId: string): number {
  const index = schema.blocks.findIndex((b) => b.id === currentBlockId);
  if (index < 0 || schema.blocks.length === 0) return 0;
  const done = history.length;
  const remaining = schema.blocks.length - index;
  return Math.min(1, done / (done + remaining));
}

/** Remove regras/condições que apontam para blocos ou finais que não existem mais. */
export function pruneLogic(schema: FormSchema): LogicRule[] {
  const ids = new Set(schema.blocks.map((b) => b.id));
  const endings = new Set(schema.endings.map((e) => e.id));
  return schema.logic
    .filter((r) => ids.has(r.from))
    .filter((r) => (r.action.type === "jump_to_block" ? ids.has(r.action.to) : endings.has(r.action.to)))
    .flatMap((r) => {
      const items = r.conditions.items.filter((c) => ids.has(c.blockId));
      // Uma regra condicional que perdeu todas as condições viraria "sempre": descartar.
      if (r.conditions.items.length > 0 && items.length === 0) return [];
      return [{ ...r, conditions: { ...r.conditions, items } }];
    });
}
