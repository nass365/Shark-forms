// npm run dev:local — app + banco de testes em memória, sem conta nem internet.
// Nenhuma variável do .env.local é usada: a produção fica fora de alcance.
// Versão compilada, mais rápida: `npm run dev:local -- --build` e depois `-- --start`.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createLocalDb } from "./local-supabase/db.mjs";
import { createMetaServer, LOCAL_META } from "./local-supabase/meta.mjs";
import { createProspectingServer, LOCAL_PROSPECTING } from "./local-supabase/prospecting.mjs";
import { OPTIMIZER_RESULTS, seed, seedCampaignResults } from "./local-supabase/seed.mjs";
import { createSupabaseServer, LOCAL_KEYS } from "./local-supabase/server.mjs";

const API_PORT = 54321;
const META_PORT = 54322;
const PROSPECTING_PORT = 54323;
const APP_PORT = process.env.PORT ?? "3100";

const mode = process.argv.includes("--build") ? "build" : process.argv.includes("--start") ? "start" : "dev";

if (mode !== "build") {
  const db = await createLocalDb();
  const passwords = new Map();
  await seedCampaignResults(db, await seed(db, passwords), OPTIMIZER_RESULTS);
  await new Promise((resolve, reject) => createSupabaseServer(db, { passwords }).once("error", reject).listen(API_PORT, "127.0.0.1", resolve));
  await new Promise((resolve, reject) => createMetaServer({ demo: true, optimizer: true }).server.once("error", reject).listen(META_PORT, "127.0.0.1", resolve));
  await new Promise((resolve, reject) => createProspectingServer().server.once("error", reject).listen(PROSPECTING_PORT, "127.0.0.1", resolve));
  console.log(`Banco local em http://127.0.0.1:${API_PORT}. Contas de teste em scripts/local-supabase/seed.mjs`);
}

// O Next não sobrescreve variáveis já definidas: as do .env.local ficam vazias.
const blocked = existsSync(".env.local")
  ? Object.fromEntries([...readFileSync(".env.local", "utf8").matchAll(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=/gm)].map((m) => [m[1], ""]))
  : {};

const next = spawn(process.execPath, ["node_modules/next/dist/bin/next", mode, ...(mode === "build" ? [] : ["--port", APP_PORT])], {
  stdio: "inherit",
  env: {
    ...process.env,
    ...blocked,
    NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${API_PORT}`,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: LOCAL_KEYS.publishable,
    SUPABASE_SECRET_KEY: LOCAL_KEYS.secret,
    NEXT_PUBLIC_SITE_URL: `http://localhost:${APP_PORT}`,
    META_APP_ID: LOCAL_META.appId,
    META_APP_SECRET: LOCAL_META.appSecret,
    META_TOKEN_ENCRYPTION_KEY: LOCAL_META.tokenKey,
    META_LOGIN_CONFIG_ID: "",
    META_WRITE_LOGIN_CONFIG_ID: "",
    // Aqui "escrever na Meta" é escrever no simulador acima.
    META_WRITE_ENABLED: "true",
    CRON_SECRET: "rotina-diaria-local",
    META_MARKETING_API_VERSION: "",
    ...LOCAL_PROSPECTING,
    PROSPECTING_LOCAL_SIMULATOR_URL: `http://127.0.0.1:${PROSPECTING_PORT}`,
    META_LOCAL_SIMULATOR_URL: `http://127.0.0.1:${META_PORT}`,
  },
});
next.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => next.kill());
