// Cópia de segurança do banco apontado pelo arquivo de variáveis. Só lê.
// node --env-file=.env.local scripts/backup.mjs C:/Users/voce/Backups-NASS
// Contém dados pessoais: guarde fora do OneDrive e do GitHub.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

const base = process.argv[2];
if (!base) throw new Error("Informe a pasta de destino.");
if (/onedrive/i.test(resolve(base))) throw new Error("Escolha uma pasta fora do OneDrive.");
const url = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin;
const headers = { apikey: process.env.SUPABASE_SECRET_KEY };
const dir = join(resolve(base), new Date().toISOString().slice(0, 19).replace(/:/g, "-"));
mkdirSync(join(dir, "arquivos"), { recursive: true });

async function call(path, init = {}) {
  const res = await fetch(url + path, { ...init, headers: { ...headers, ...init.headers }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path.split("?")[0]}: ${res.status}`);
  return res;
}
function save(name, rows, expected) {
  if (expected !== undefined && rows.length !== expected) throw new Error(`${name}: copiou ${rows.length} de ${expected}`);
  const file = join(dir, `${name}.json`);
  writeFileSync(file, JSON.stringify(rows, null, 2));
  if (JSON.parse(readFileSync(file, "utf8")).length !== rows.length) throw new Error(`${name}: arquivo incompleto`);
  console.log(`${name}: ${rows.length}`);
}

const { definitions } = await (await call("/rest/v1/")).json();
for (const [table, def] of Object.entries(definitions).sort()) {
  // Ordem fixa pela chave primária: sem ela, páginas poderiam repetir ou pular linhas.
  const key = Object.entries(def.properties).filter(([, p]) => p.description?.includes("<pk/>")).map(([name]) => name);
  const rows = [];
  let total;
  do {
    const res = await call(`/rest/v1/${table}?select=*${key.length ? `&order=${key.join(",")}` : ""}&limit=1000&offset=${rows.length}`, { headers: { Prefer: "count=exact" } });
    const page = await res.json();
    total = Number(res.headers.get("content-range").split("/")[1]);
    if (!page.length) break;
    rows.push(...page);
  } while (rows.length < total);
  save(table, rows, total);
}

const users = [];
for (let page = 1; ; page++) {
  const batch = (await (await call(`/auth/v1/admin/users?page=${page}&per_page=100`)).json()).users;
  users.push(...batch.map(({ id, email, created_at }) => ({ id, email, created_at })));
  if (batch.length < 100) break;
}
save("contas-sem-senha", users);

const files = [];
async function walk(bucket, prefix) {
  for (let offset = 0; ; offset += 100) {
    const items = await (await call(`/storage/v1/object/list/${bucket}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prefix, limit: 100, offset, sortBy: { column: "name", order: "asc" } }) })).json();
    for (const item of items) {
      const path = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.id === null) await walk(bucket, path);
      else {
        const target = resolve(dir, "arquivos", bucket, path);
        if (!target.startsWith(resolve(dir, "arquivos") + sep)) throw new Error("caminho de arquivo inválido");
        const body = Buffer.from(await (await call(`/storage/v1/object/${bucket}/${path.split("/").map(encodeURIComponent).join("/")}`)).arrayBuffer());
        if (item.metadata?.size !== undefined && item.metadata.size !== body.length) throw new Error("arquivo incompleto");
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, body);
        files.push({ bucket, path, size: body.length });
      }
    }
    if (items.length < 100) return;
  }
}
for (const bucket of await (await call("/storage/v1/bucket")).json()) await walk(bucket.name, "");
save("lista-de-arquivos", files);
console.log(`Cópia completa em ${dir}`);
