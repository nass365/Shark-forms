import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { createLocalDb, runAs } from "../../scripts/local-supabase/db.mjs";

let db: PGlite;
beforeAll(async () => {
  db = await createLocalDb();
}, 60_000);

const consume = (role: "anon" | "authenticated" | "service_role", key: string) =>
  runAs(db, { role }, async (tx) => (await tx.query<{ ok: boolean }>("select public.consume_rate_limit($1, 2, 60) ok", [key])).rows[0].ok);

describe("consume_rate_limit", () => {
  it("bloqueia só depois do limite e volta a liberar quando a janela vence", async () => {
    expect([await consume("service_role", "a"), await consume("service_role", "a"), await consume("service_role", "a")]).toEqual([true, true, false]);
    expect(await consume("service_role", "b")).toBe(true);
    await db.query("update private.rate_limits set reset_at = now() - interval '1 second' where key = 'a'");
    expect(await consume("service_role", "a")).toBe(true);
  });

  it.each(["anon", "authenticated"] as const)("%s não executa a função nem lê a tabela", async (role) => {
    await expect(consume(role, "x")).rejects.toMatchObject({ code: "42501" });
    await expect(runAs(db, { role }, (tx) => tx.query("select * from private.rate_limits"))).rejects.toMatchObject({ code: "42501" });
  });
});
