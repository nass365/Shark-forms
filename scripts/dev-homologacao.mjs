// App deste computador ligado ao banco de TESTE do Supabase (.env.homologacao.local).
// As chaves do .env.local (site real) ficam vazias: a produção fica fora de alcance.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const read = (file) => (existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {});
const real = read(".env.local");
const test = read(".env.homologacao.local");
if (!test.NEXT_PUBLIC_SUPABASE_URL || !test.SUPABASE_SECRET_KEY) throw new Error("Preencha .env.homologacao.local primeiro.");
if (real.NEXT_PUBLIC_SUPABASE_URL && new URL(real.NEXT_PUBLIC_SUPABASE_URL).host === new URL(test.NEXT_PUBLIC_SUPABASE_URL).host)
  throw new Error("O banco de teste é o mesmo do .env.local. Nada foi iniciado.");

const next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--port", "3200"], {
  stdio: "inherit",
  env: {
    ...process.env,
    ...Object.fromEntries(Object.keys(real).map((key) => [key, ""])),
    ...test,
    NEXT_PUBLIC_SITE_URL: "http://localhost:3200",
    NODE_OPTIONS: "--use-system-ca",
  },
});
next.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => next.kill());
