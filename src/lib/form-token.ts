import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { getSecretKey } from "@/lib/supabase/admin";

/**
 * Proteção anti-spam dos endpoints públicos.
 *
 * Ao abrir a página pública, o servidor emite um token assinado (HMAC) com o
 * horário de abertura e o ID do formulário. Gravações de respostas e envios de
 * arquivos só são aceitos com um token válido, o que obriga o visitante a ter
 * carregado a página e permite descartar envios rápidos demais para um humano.
 */

export const TOKEN_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Tempo mínimo entre abrir a página e concluir o formulário. */
export const MIN_FILL_MS = 2500;
/** Quantas respostas concluídas um mesmo IP pode enviar a um formulário por hora. */
export const MAX_COMPLETIONS_PER_IP_HOUR = 10;

function secret(): string {
  const value = process.env.FORM_TOKEN_SECRET || getSecretKey();
  if (!value) throw new Error("Defina SUPABASE_SECRET_KEY (ou FORM_TOKEN_SECRET) em .env.local");
  return value;
}

function sign(formId: string, issuedAt: number): string {
  return createHmac("sha256", secret()).update(`${formId}.${issuedAt}`).digest("base64url");
}

export function issueFormToken(formId: string, now = Date.now()): string {
  return `${now}.${sign(formId, now)}`;
}

export type TokenCheck = { ok: true; ageMs: number } | { ok: false; reason: "invalid" | "expired" };

export function verifyFormToken(formId: string, token: string | undefined, now = Date.now()): TokenCheck {
  if (!token) return { ok: false, reason: "invalid" };
  const [issuedRaw, signature] = token.split(".");
  const issuedAt = Number(issuedRaw);
  if (!Number.isSafeInteger(issuedAt) || !signature) return { ok: false, reason: "invalid" };

  const expected = Buffer.from(sign(formId, issuedAt));
  const received = Buffer.from(signature);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return { ok: false, reason: "invalid" };

  const ageMs = now - issuedAt;
  // Pequena tolerância para relógios ligeiramente adiantados.
  if (ageMs < -60_000 || ageMs > TOKEN_MAX_AGE_MS) return { ok: false, reason: "expired" };
  return { ok: true, ageMs };
}

/** Identificador do IP sem guardar o IP em si (hash com segredo, truncado). */
export function hashIp(ip: string): string {
  return createHash("sha256").update(`${secret()}:${ip}`).digest("hex").slice(0, 24);
}
