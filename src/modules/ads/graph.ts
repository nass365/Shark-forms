import "server-only";
import { createHmac } from "node:crypto";
import type { MetaConfig } from "./config";

/**
 * Cliente da Graph API, SOMENTE LEITURA: só existe GET. Nada aqui consegue
 * criar, editar, pausar ou excluir campanhas.
 * O token vai no cabeçalho, nunca na URL, para não parar em logs.
 */
export type MetaErrorKind = "expired" | "permission" | "rate_limit" | "unavailable" | "invalid";

export class MetaError extends Error {
  constructor(
    readonly kind: MetaErrorKind,
    readonly code: number | null = null,
    readonly subcode: number | null = null,
  ) {
    // A mensagem original pode citar contas e parâmetros: fica só o código.
    super(`Meta: ${kind} (${code ?? "rede"}${subcode ? `/${subcode}` : ""})`);
  }
}

const RATE_LIMIT = new Set([4, 17, 32, 613]);
export function classifyError(code: number | null, status: number): MetaErrorKind {
  if (code === 190 || code === 102) return "expired";
  if (code !== null && (RATE_LIMIT.has(code) || (code >= 80000 && code <= 80014))) return "rate_limit";
  if (code === 10 || (code !== null && code >= 200 && code <= 299)) return "permission";
  if (code === 1 || code === 2 || status >= 500) return "unavailable";
  if (status === 429) return "rate_limit";
  return "invalid";
}

type ErrorBody = { error?: { code?: number; error_subcode?: number } };
export type Params = Record<string, string | number | object | undefined>;
export type Credentials = Pick<MetaConfig, "graphUrl" | "appSecret"> & { token: string };

/** Usado também pelo OAuth, que não tem token ainda. */
export async function requestJson<T>(url: string, init: RequestInit): Promise<T> {
  let res: Response;
  let body: unknown;
  try {
    res = await fetch(url, { ...init, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15_000) });
    body = await res.json();
  } catch {
    throw new MetaError("unavailable");
  }
  const error = (body as ErrorBody | null)?.error;
  if (!res.ok || error) {
    const code = typeof error?.code === "number" ? error.code : null;
    throw new MetaError(classifyError(code, res.status), code, error?.error_subcode ?? null);
  }
  return body as T;
}

export const appSecretProof = (token: string, secret: string) => createHmac("sha256", secret).update(token).digest("hex");

export function graphGet<T>({ graphUrl, appSecret, token }: Credentials, path: string, params: Params = {}): Promise<T> {
  const qs = new URLSearchParams({ appsecret_proof: appSecretProof(token, appSecret) });
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) qs.set(key, typeof value === "object" ? JSON.stringify(value) : String(value));
  }
  return requestJson<T>(`${graphUrl}/${path}?${qs}`, { method: "GET", headers: { Authorization: `Bearer ${token}` } });
}

type Page = { data?: unknown[]; paging?: { cursors?: { after?: string }; next?: string } };
const PAGE_SIZE = 200;
const MAX_PAGES = 10;

/** Percorre as páginas pelo cursor. Não segue `paging.next`: aquela URL traz o token. */
export async function graphList(credentials: Credentials, path: string, params: Params): Promise<{ items: unknown[]; truncated: boolean }> {
  const items: unknown[] = [];
  let after: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await graphGet<Page>(credentials, path, { limit: PAGE_SIZE, ...params, after });
    items.push(...(result.data ?? []));
    after = result.paging?.next ? result.paging.cursors?.after : undefined;
    if (!after) return { items, truncated: false };
  }
  return { items, truncated: true };
}
