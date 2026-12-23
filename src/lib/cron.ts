import "server-only";
import { timingSafeEqual } from "node:crypto";

/** Confere o CRON_SECRET que a Vercel envia. Sem segredo configurado, ninguém entra. */
export function isCron(request: Request): boolean {
  const secret = process.env.CRON_SECRET?.trim() ?? "";
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return secret.length >= 16 && given.length === expected.length && timingSafeEqual(given, expected);
}
