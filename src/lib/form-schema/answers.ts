import type { Block, FormSchema } from "./schema";
import { computePath } from "./logic";
import { isAllowedFileType, isFileAnswer, type FileAnswer } from "./files";

/**
 * Valor de resposta aceito por bloco. Respostas são armazenadas em
 * `responses.answers` como { [blockId]: AnswerValue }.
 */
export type AnswerValue = string | number | boolean | string[] | FileAnswer[];
export type Answers = Record<string, AnswerValue>;

export type AnswerValidationResult =
  | { ok: true; answers: Answers }
  | { ok: false; errors: Record<string, string> };

export type ValidationContext = {
  /** Prefixo obrigatório do caminho de arquivos enviados (ex.: `${formId}/${sessionId}/`). */
  filePathPrefix?: string;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^[+()\d\s.-]{8,20}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isEmptyValue(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === "string" && value.trim() === "") ||
    (Array.isArray(value) && value.length === 0)
  );
}

/** Valida um valor para um bloco. Retorna o valor normalizado ou uma mensagem de erro. */
export function validateBlockAnswer(
  block: Block,
  value: unknown,
  context: ValidationContext = {},
): { value: AnswerValue } | { error: string } {
  switch (block.type) {
    case "short_text":
    case "long_text": {
      if (typeof value !== "string") return { error: "Texto inválido" };
      const text = value.trim();
      const max = block.properties.maxLength ?? (block.type === "short_text" ? 1000 : 10000);
      const min = block.properties.minLength;
      if (min !== undefined && text.length < min) return { error: `Mínimo de ${min} caracteres` };
      if (text.length > max) return { error: `Máximo de ${max} caracteres` };
      return { value: text };
    }
    case "name": {
      if (typeof value !== "string") return { error: "Nome inválido" };
      const text = value.trim().replace(/\s+/g, " ");
      if (text.length < 2) return { error: "Informe seu nome" };
      if (text.length > 200) return { error: "Nome muito longo" };
      return { value: text };
    }
    case "email":
      if (typeof value !== "string" || !EMAIL_RE.test(value.trim())) return { error: "Informe um e-mail válido" };
      return { value: value.trim().toLowerCase() };
    case "phone":
      if (typeof value !== "string" || !PHONE_RE.test(value.trim())) return { error: "Informe um telefone válido" };
      return { value: value.trim() };
    case "url": {
      if (typeof value !== "string") return { error: "Link inválido" };
      const raw = value.trim();
      const candidate = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      try {
        const url = new URL(candidate);
        if (!url.hostname.includes(".")) return { error: "Informe um link válido" };
        return { value: url.toString() };
      } catch {
        return { error: "Informe um link válido" };
      }
    }
    case "number": {
      const n = typeof value === "number" ? value : typeof value === "string" ? Number(value.replace(",", ".")) : NaN;
      if (!Number.isFinite(n)) return { error: "Informe um número" };
      if (block.properties.integerOnly && !Number.isInteger(n)) return { error: "Informe um número inteiro" };
      if (block.properties.min !== undefined && n < block.properties.min) return { error: `O mínimo é ${block.properties.min}` };
      if (block.properties.max !== undefined && n > block.properties.max) return { error: `O máximo é ${block.properties.max}` };
      return { value: n };
    }
    case "multiple_choice":
    case "dropdown": {
      if (typeof value !== "string") return { error: "Selecione uma opção" };
      const valid = block.properties.choices.some((c) => c.id === value);
      const allowOther = block.type === "multiple_choice" && block.properties.allowOther;
      if (!valid && !allowOther) return { error: "Opção inválida" };
      if (!valid && value.trim().length > 500) return { error: "Resposta muito longa" };
      return { value: valid ? value : value.trim() };
    }
    case "checkboxes": {
      if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) return { error: "Seleção inválida" };
      const ids = new Set(block.properties.choices.map((c) => c.id));
      const unique = Array.from(new Set(value as string[]));
      if (!unique.every((v) => ids.has(v))) return { error: "Seleção inválida" };
      const { minSelections, maxSelections } = block.properties;
      if (minSelections !== undefined && unique.length < minSelections) return { error: `Selecione ao menos ${minSelections}` };
      if (maxSelections !== undefined && unique.length > maxSelections) return { error: `Selecione no máximo ${maxSelections}` };
      return { value: unique };
    }
    case "yes_no":
      if (typeof value !== "boolean") return { error: "Escolha sim ou não" };
      return { value };
    case "rating": {
      const n = typeof value === "number" ? value : NaN;
      if (!Number.isInteger(n) || n < 1 || n > block.properties.steps) return { error: "Escolha uma nota" };
      return { value: n };
    }
    case "opinion_scale": {
      const n = typeof value === "number" ? value : NaN;
      if (!Number.isInteger(n) || n < block.properties.from || n > block.properties.to) return { error: "Escolha uma nota" };
      return { value: n };
    }
    case "date": {
      if (typeof value !== "string" || !DATE_RE.test(value) || Number.isNaN(Date.parse(value))) return { error: "Data inválida" };
      const { minDate, maxDate } = block.properties;
      if (minDate && value < minDate) return { error: "Data anterior ao permitido" };
      if (maxDate && value > maxDate) return { error: "Data posterior ao permitido" };
      return { value };
    }
    case "file_upload": {
      if (!Array.isArray(value) || !value.every(isFileAnswer)) return { error: "Arquivo inválido" };
      const files = value as FileAnswer[];
      const { maxFiles, maxSizeMb, accept } = block.properties;
      if (files.length > maxFiles) return { error: `Envie no máximo ${maxFiles} arquivo(s)` };
      for (const f of files) {
        if (f.size > maxSizeMb * 1024 * 1024) return { error: `Cada arquivo deve ter até ${maxSizeMb} MB` };
        if (!isAllowedFileType(f.type, accept)) return { error: "Tipo de arquivo não permitido" };
        if (context.filePathPrefix !== undefined && !f.path.startsWith(`${context.filePathPrefix}${block.id}/`)) {
          return { error: "Arquivo inválido" };
        }
      }
      return { value: files.map((f) => ({ path: f.path, name: f.name.slice(0, 200), size: f.size, type: f.type })) };
    }
    case "statement":
      return { error: "Bloco informativo não recebe resposta" };
  }
}

/** Valor obrigatório ausente? (blocos informativos nunca são obrigatórios) */
export function isMissingRequired(block: Block, value: unknown): boolean {
  return block.required && block.type !== "statement" && isEmptyValue(value);
}

/**
 * Valida as respostas recebidas contra o schema publicado.
 * - Chaves desconhecidas são erro.
 * - Em respostas completas, a obrigatoriedade vale apenas para as perguntas
 *   do caminho percorrido (respeita a lógica condicional).
 */
export function validateAnswers(
  schema: FormSchema,
  raw: unknown,
  options: { complete: boolean } & ValidationContext,
): AnswerValidationResult {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, errors: { _root: "Formato de respostas inválido" } };
  }
  const input = raw as Record<string, unknown>;
  const blocks = new Map(schema.blocks.map((b) => [b.id, b]));
  const errors: Record<string, string> = {};
  const answers: Answers = {};

  for (const [key, value] of Object.entries(input)) {
    const block = blocks.get(key);
    if (!block) {
      errors[key] = "Pergunta inexistente";
      continue;
    }
    if (isEmptyValue(value)) continue;
    const result = validateBlockAnswer(block, value, options);
    if ("error" in result) errors[key] = result.error;
    else answers[key] = result.value;
  }

  if (options.complete) {
    const { blockIds } = computePath(schema, answers);
    for (const id of blockIds) {
      const block = blocks.get(id)!;
      if (isMissingRequired(block, answers[id]) && !errors[id]) errors[id] = "Resposta obrigatória";
    }
  }

  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, answers };
}

/** Converte um valor armazenado em texto legível, usando os rótulos das opções. */
export function formatAnswer(block: Block | undefined, value: unknown): string {
  if (value === undefined || value === null || value === "") return "—";
  if (Array.isArray(value) && value.every(isFileAnswer)) return value.map((f) => f.name).join(", ");
  if (!block) return Array.isArray(value) ? value.join(", ") : String(value);
  switch (block.type) {
    case "multiple_choice":
    case "dropdown":
      return block.properties.choices.find((c) => c.id === value)?.label ?? String(value);
    case "checkboxes":
      return (Array.isArray(value) ? value : [value])
        .map((v) => block.properties.choices.find((c) => c.id === v)?.label ?? String(v))
        .join(", ");
    case "yes_no":
      return value === true ? block.properties.yesLabel || "Sim" : value === false ? block.properties.noLabel || "Não" : String(value);
    case "rating":
      return `${value} / ${block.properties.steps}`;
    case "date":
      return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
        ? `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}`
        : String(value);
    default:
      return Array.isArray(value) ? value.join(", ") : String(value);
  }
}
