import { UnauthorizedError } from "@/lib/auth";

/** Mensagens escritas nas funções do banco (raise exception) já são para o usuário. */
const DATABASE_MESSAGES = new Set(["22023", "P0002"]);

export function actionError(error: unknown, fallback: string, byCode: Record<string, string> = {}): { ok: false; error: string } {
  if (error instanceof UnauthorizedError) return { ok: false, error: "Sessão expirada ou sem permissão para isso." };
  const { code, message } = (error ?? {}) as { code?: string; message?: string };
  if (code && byCode[code]) return { ok: false, error: byCode[code] };
  if (code === "42501") return { ok: false, error: "Você não tem permissão para isso." };
  if (code && message && DATABASE_MESSAGES.has(code)) return { ok: false, error: message };
  // Só código e mensagem: o detalhe do Postgres pode conter telefone ou e-mail.
  console.error(fallback, { code, message });
  return { ok: false, error: fallback };
}
