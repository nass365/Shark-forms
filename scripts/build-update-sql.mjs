// Junta as migrações do NASS OS em um arquivo só, para colar no SQL Editor.
// Fica fora a que fecha a listagem pública: ela só pode rodar depois do site novo no ar.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { migrationFiles } from "./local-supabase/db.mjs";

const SUPABASE = join(dirname(fileURLToPath(import.meta.url)), "../supabase");
const FIRST = "20261224000000";
export const AFTER_DEPLOY = "20261227000000_close_public_form_listing.sql";
export const UPDATE_FILE = join(SUPABASE, "atualizacao-nass-os.sql");

export function buildUpdateSql() {
  const parts = migrationFiles()
    .filter((file) => file >= FIRST && file !== AFTER_DEPLOY)
    .map((file) => `-- ===== ${file} =====\n${readFileSync(join(SUPABASE, "migrations", file), "utf8").replace(/\r\n/g, "\n").trim()}\n`);
  return [
    "-- Atualização do Shark Forms para o NASS OS. Gerado por scripts/build-update-sql.mjs: não edite à mão.",
    "-- Execute UMA vez, no SQL Editor. Se algo falhar, nada é aplicado.",
    "begin;\n",
    ...parts,
    "commit;\n",
  ].join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) writeFileSync(UPDATE_FILE, buildUpdateSql());
