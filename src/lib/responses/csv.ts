import type { Block, FormSchema } from "@/lib/form-schema/schema";
import { formatAnswer } from "@/lib/form-schema/answers";
import { formatDateTime } from "@/lib/format";
import type { ResponseStatus } from "@/types/database";

/**
 * Montagem do CSV de respostas.
 * - Separador ";" e BOM UTF-8: abre corretamente no Excel em português.
 * - Proteção contra injeção de fórmulas: células que começam com = + - @
 *   (ou tab/CR) recebem um apóstrofo na frente.
 */

export const CSV_SEPARATOR = ";";
export const CSV_BOM = "﻿";

export type CsvResponse = {
  id: string;
  formId: string;
  formTitle: string;
  status: ResponseStatus;
  createdAt: string;
  completedAt: string | null;
  answers: Record<string, unknown>;
  metadata: Record<string, unknown>;
  schema: FormSchema | null;
};

export function csvCell(value: unknown): string {
  let text = value === undefined || value === null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[";\n\r,]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function csvRow(values: unknown[]): string {
  return values.map(csvCell).join(CSV_SEPARATOR);
}

type Column = { key: string; header: string; formId: string; block: Block };

const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "utm_id"] as const;

/**
 * Colunas de perguntas: na ordem do formulário. Com vários formulários, o
 * cabeçalho leva o nome do formulário para não misturar perguntas iguais.
 */
function questionColumns(responses: CsvResponse[]): Column[] {
  const columns: Column[] = [];
  const seenForms = new Set<string>();
  const multipleForms = new Set(responses.map((r) => r.formId)).size > 1;
  for (const r of responses) {
    if (seenForms.has(r.formId) || !r.schema) continue;
    seenForms.add(r.formId);
    for (const block of r.schema.blocks) {
      if (block.type === "statement") continue;
      const title = block.title || "Pergunta sem título";
      columns.push({ key: `${r.formId}:${block.id}`, header: multipleForms ? `${r.formTitle} — ${title}` : title, formId: r.formId, block });
    }
  }
  return columns;
}

export function buildResponsesCsv(responses: CsvResponse[]): string {
  const columns = questionColumns(responses);
  const lines = [
    csvRow([
      "ID da resposta",
      "Formulário",
      "Status",
      "Iniciada em",
      "Concluída em",
      ...columns.map((c) => c.header),
      ...UTM_KEYS,
      "Origem (referrer)",
    ]),
  ];
  for (const r of responses) {
    lines.push(
      csvRow([
        r.id,
        r.formTitle,
        r.status === "completed" ? "Concluída" : "Parcial",
        formatDateTime(r.createdAt),
        r.completedAt ? formatDateTime(r.completedAt) : "",
        ...columns.map((c) => {
          if (c.formId !== r.formId) return "";
          const value = r.answers[c.block.id];
          return value === undefined ? "" : formatAnswer(c.block, value);
        }),
        ...UTM_KEYS.map((k) => r.metadata[k] ?? ""),
        r.metadata.referrer ?? "",
      ]),
    );
  }
  return CSV_BOM + lines.join("\r\n") + "\r\n";
}
