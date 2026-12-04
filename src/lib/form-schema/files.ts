import type { FileCategory } from "./schema";

export type FileAnswer = { path: string; name: string; size: number; type: string };

const MIME_BY_CATEGORY: Record<Exclude<FileCategory, "any">, string[]> = {
  image: ["image/png", "image/jpeg", "image/gif", "image/webp", "image/heic", "image/heif"],
  pdf: ["application/pdf"],
  document: [
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.oasis.opendocument.text",
    "application/rtf",
    "text/plain",
  ],
  spreadsheet: [
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.oasis.opendocument.spreadsheet",
    "text/csv",
  ],
};

/** Tipos nunca aceitos, mesmo com "qualquer arquivo". */
const BLOCKED = ["text/html", "application/javascript", "text/javascript", "application/x-msdownload", "image/svg+xml"];

export const FILE_CATEGORY_LABELS: Record<FileCategory, string> = {
  image: "Imagens",
  pdf: "PDF",
  document: "Documentos",
  spreadsheet: "Planilhas",
  any: "Qualquer arquivo",
};

export function isAllowedFileType(mime: string, accept: FileCategory[]): boolean {
  const type = mime.toLowerCase();
  if (!type || BLOCKED.includes(type)) return false;
  if (accept.includes("any")) return true;
  return accept.some((c) => c !== "any" && MIME_BY_CATEGORY[c].includes(type));
}

/** Valor para o atributo accept do <input type="file">. */
export function acceptAttribute(accept: FileCategory[]): string | undefined {
  if (accept.includes("any")) return undefined;
  return accept.flatMap((c) => (c === "any" ? [] : MIME_BY_CATEGORY[c])).join(",");
}

export function isFileAnswer(value: unknown): value is FileAnswer {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return typeof v.path === "string" && typeof v.name === "string" && typeof v.size === "number" && typeof v.type === "string";
}

export function sanitizeFileName(name: string): string {
  const cleaned = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+/, "");
  return (cleaned || "arquivo").slice(-80);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
