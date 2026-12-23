import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { AFTER_DEPLOY, UPDATE_FILE, buildUpdateSql } from "../../scripts/build-update-sql.mjs";
import { applyMigration, createLocalDb, runAs } from "../../scripts/local-supabase/db.mjs";

/** Ensaio da atualização de produção: banco antigo, já com dados, recebendo o arquivo único. */
const OWNER = "00000000-0000-4000-8000-000000000001";
const sql = readFileSync(UPDATE_FILE, "utf8").replace(/\r\n/g, "\n");
const count = async (db: PGlite, query: string) => (await db.query<{ n: number }>(`select count(*)::int n from ${query}`)).rows[0].n;

async function oldDatabase() {
  const db = await createLocalDb({ until: "20261224000000" });
  await db.query("insert into auth.users (id, email) values ($1, 'dono@nass.test')", [OWNER]);
  await db.query("insert into app_admins (user_id) values ($1)", [OWNER]);
  await db.exec(`
    insert into forms (title, slug, status, schema, published_schema, published_at)
      values ('Antigo', 'antigo', 'published', '{"blocks":[]}', '{"blocks":[]}', now());
    insert into responses (form_id, answers, status, completed_at)
      select id, '{}', 'completed', now() from forms;`);
  return db;
}

describe("arquivo único de atualização", () => {
  it("está em dia com as migrações", () => {
    expect(sql).toBe(buildUpdateSql());
    expect(sql).not.toContain(AFTER_DEPLOY);
  });

  // O mesmo banco serve aos dois: a falha não pode deixar rastro que atrapalhe a tentativa seguinte.
  let db: PGlite;
  beforeAll(async () => {
    db = await oldDatabase();
  });

  it("falha no meio não deixa nada pela metade", async () => {
    await expect(db.exec(sql.replace(/commit;\s*$/, "select 1/0;\ncommit;"))).rejects.toThrow(/division by zero/);
    await db.exec("rollback");
    expect(await count(db, "pg_tables where schemaname = 'public' and tablename = 'clients'")).toBe(0);
    expect(await count(db, "forms")).toBe(1);
  });

  it("atualiza sem perder dados, e o site antigo continua lendo o formulário", async () => {
    await db.exec(sql);
    expect(await count(db, "forms")).toBe(1);
    expect(await count(db, "responses where status = 'completed'")).toBe(1);
    expect(await count(db, "agency_members where role = 'owner'")).toBe(1);
    const read = "select id, slug, published_schema from forms where slug = 'antigo'";
    expect((await runAs(db, { role: "anon" }, (tx) => tx.query(read))).rows).toHaveLength(1);
    expect((await runAs(db, { role: "authenticated", userId: OWNER }, (tx) => tx.query(read))).rows).toHaveLength(1);
    // O site antigo ainda grava respostas entre a atualização do banco e a do código.
    await runAs(db, { role: "service_role" }, (tx) => tx.query("insert into responses (form_id, answers) select id, '{}' from forms"));

    await applyMigration(db, AFTER_DEPLOY);
    await expect(runAs(db, { role: "anon" }, (tx) => tx.query(read))).rejects.toThrow(/permission denied/);
  });
});
