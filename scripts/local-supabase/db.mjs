// Postgres em memória (PGlite) com o mínimo do Supabase: papéis, auth.uid(),
// storage e os privilégios padrão. Roda as MESMAS migrações de supabase/migrations.
// Usado pelos testes e pelo ambiente local (npm run dev:local). Nunca em produção.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), "../../supabase/migrations");

const BOOTSTRAP = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create schema storage;
grant usage on schema auth, storage, public to anon, authenticated, service_role;
create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as
  $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
grant execute on function auth.uid() to public;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
-- O pior caso dos dois mundos: projetos antigos concedem tudo em public (um revoke esquecido
-- vazaria para o público) e os novos não concedem nada (um grant esquecido travaria o servidor).
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on sequences to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
`;

export function migrationFiles() {
  return readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort();
}

/** @param {{ until?: string }} [options] `until`: para antes desta migração (testa a migração de dados existentes). */
export async function createLocalDb(options = {}) {
  const db = new PGlite();
  await db.exec(BOOTSTRAP);
  for (const file of migrationFiles()) {
    if (options.until && file >= options.until) break;
    await applyMigration(db, file);
  }
  return db;
}

/** @param {PGlite} db @param {string} file */
export async function applyMigration(db, file) {
  try {
    await db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
  } catch (error) {
    throw new Error(`${file}: ${error instanceof Error ? error.message : error}`, { cause: error });
  }
}

/**
 * Executa como um papel do Supabase, com RLS valendo.
 * @template T
 * @param {PGlite} db
 * @param {{ role: "anon" | "authenticated" | "service_role", userId?: string }} who
 * @param {(tx: import("@electric-sql/pglite").Transaction) => Promise<T>} run
 * @returns {Promise<T>}
 */
export function runAs(db, who, run) {
  return db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [who.userId ? JSON.stringify({ sub: who.userId, role: who.role }) : ""]);
    await tx.exec(`set local role ${who.role}`);
    return run(tx);
  });
}
