// Imitação mínima do Supabase (PostgREST + Auth) sobre o Postgres em memória.
// Serve só para desenvolver e testar neste computador: escuta em 127.0.0.1,
// os dados somem ao fechar e só entende os recursos que este app usa.
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { runAs } from "./db.mjs";

export const LOCAL_KEYS = { publishable: "sb_publishable_local", secret: "sb_secret_local" };
const JWT_SECRET = "somente-ambiente-local";
const HOUR = 3600;

const b64 = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
const sign = (body) => createHmac("sha256", JWT_SECRET).update(body).digest("base64url");

function createToken(user) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: user.id, email: user.email, role: "authenticated", aud: "authenticated", iat: now, exp: now + HOUR, session_id: randomUUID() })}`;
  return `${body}.${sign(body)}`;
}

function readToken(token) {
  const [head, payload, signature] = token.split(".");
  const expected = Buffer.from(sign(`${head}.${payload}`));
  const given = Buffer.from(signature ?? "");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
  return claims.exp * 1000 > Date.now() ? claims : null;
}

class HttpError extends Error {
  constructor(status, body) {
    super(body.message ?? body.msg);
    this.status = status;
    this.body = body;
  }
}

const ident = (name) => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(name)) throw new HttpError(400, { code: "PGRST100", message: `nome inválido: ${name}` });
  return `"${name}"`;
};

/** @param {import("@electric-sql/pglite").PGlite} db @param {{ passwords: Map<string, string> }} options */
export function createSupabaseServer(db, { passwords }) {
  const refreshTokens = new Map();
  const columnTypes = new Map();

  async function columnsOf(table) {
    if (!columnTypes.has(table)) {
      const { rows } = await db.query(
        "select attname, format_type(atttypid, atttypmod) as type from pg_attribute where attrelid = to_regclass($1) and attnum > 0 and not attisdropped",
        [`public.${ident(table)}`],
      );
      if (rows.length === 0) throw new HttpError(404, { code: "PGRST205", message: `tabela não encontrada: ${table}` });
      columnTypes.set(table, new Map(rows.map((r) => [r.attname, r.type])));
    }
    return columnTypes.get(table);
  }

  function selectList(table, raw) {
    if (!raw || raw === "*") return "t.*";
    return raw
      .split(/,(?![^(]*\))/)
      .map((item) => {
        const embed = /^(\w+)\((.*)\)$/.exec(item.trim());
        if (!embed) return `t.${ident(item.trim())}`;
        const [, other, columns] = embed;
        if (columns === "count") {
          return `(select json_build_array(json_build_object('count', count(*))) from public.${ident(other)} e where e.${ident(`${table.replace(/s$/, "")}_id`)} = t.id) as ${ident(other)}`;
        }
        const list = columns.split(",").map((c) => `e.${ident(c.trim())}`).join(", ");
        return `(select row_to_json(x) from (select ${list} from public.${ident(other)} e where e.id = t.${ident(`${other.replace(/s$/, "")}_id`)}) x) as ${ident(other)}`;
      })
      .join(", ");
  }

  const OPERATORS = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=", ilike: "ilike", like: "like" };
  const RESERVED = new Set(["select", "order", "limit", "offset", "on_conflict", "columns"]);

  function whereClause(params, types, values) {
    const parts = [];
    for (const [key, raw] of params) {
      if (RESERVED.has(key)) continue;
      const dot = raw.indexOf(".");
      const op = raw.slice(0, dot);
      const value = raw.slice(dot + 1);
      const json = /^(\w+)->>(\w+)$/.exec(key);
      const column = json ? `t.${ident(json[1])}->>'${json[2]}'` : `t.${ident(key)}`;
      const type = json ? "text" : types.get(key);
      if (!type) throw new HttpError(400, { code: "42703", message: `coluna não encontrada: ${key}` });
      const bind = (v) => `$${values.push(v)}::text::${type}`;
      if (op === "is" && value === "null") parts.push(`${column} is null`);
      else if (op === "in") {
        const list = value.slice(1, -1).match(/"(?:[^"\\]|\\.)*"|[^,]+/g) ?? [];
        parts.push(list.length ? `${column} in (${list.map((v) => bind(v.replace(/^"|"$/g, ""))).join(", ")})` : "false");
      } else if (OPERATORS[op]) parts.push(`${column} ${OPERATORS[op]} ${bind(value)}`);
      else throw new HttpError(400, { code: "PGRST100", message: `filtro não suportado no ambiente local: ${key}=${raw}` });
    }
    return parts.length ? ` where ${parts.join(" and ")}` : "";
  }

  async function rest(req, url, body, who) {
    const target = url.pathname.slice("/rest/v1/".length);
    if (target.startsWith("rpc/")) return rpc(target.slice(4), body ?? {}, who);

    const types = await columnsOf(target);
    const table = `public.${ident(target)}`;
    const params = url.searchParams;
    const prefer = String(req.headers.prefer ?? "");
    const exact = prefer.includes("count=exact");
    const single = String(req.headers.accept ?? "").includes("vnd.pgrst.object");
    const wantsRows = req.method === "GET" || req.method === "HEAD" || prefer.includes("return=representation");
    const list = selectList(target, params.get("select"));

    return runAs(db, who, async (tx) => {
      const values = [];
      let rows;
      let total = null;
      if (req.method === "GET" || req.method === "HEAD") {
        const where = whereClause(params, types, values);
        if (exact) total = (await tx.query(`select count(*)::int as n from ${table} t${where}`, values)).rows[0].n;
        const offset = Number(params.get("offset") ?? 0);
        if (exact && offset > 0 && offset >= total) throw new HttpError(416, { code: "PGRST103", message: "Requested range not satisfiable" });
        const order = (params.get("order") ?? "")
          .split(",")
          .filter(Boolean)
          .map((o) => `t.${ident(o.split(".")[0])} ${o.includes(".desc") ? "desc" : "asc"}`)
          .join(", ");
        const limit = params.has("limit") ? ` limit ${Number(params.get("limit"))}` : "";
        rows = req.method === "HEAD" ? [] : await json(tx, `select ${list} from ${table} t${where}${order ? ` order by ${order}` : ""}${limit} offset ${offset}`, values);
      } else {
        let sql;
        if (req.method === "POST") {
          const records = Array.isArray(body) ? body : [body];
          const columns = [...new Set(records.flatMap((r) => Object.keys(r)))];
          for (const c of columns) if (!types.has(c)) throw new HttpError(400, { code: "PGRST204", message: `coluna não encontrada: ${c}` });
          const names = columns.map(ident).join(", ");
          const conflict = (params.get("on_conflict") ?? "id").split(",").map(ident).join(", ");
          const resolution = prefer.includes("ignore-duplicates")
            ? ` on conflict (${conflict}) do nothing`
            : prefer.includes("merge-duplicates")
              ? ` on conflict (${conflict}) do update set ${columns.map((c) => `${ident(c)} = excluded.${ident(c)}`).join(", ")}`
              : "";
          sql = `insert into ${table} as t (${names}) select ${names} from json_populate_recordset(null::${table}, $${values.push(JSON.stringify(records))}::text::json)${resolution}`;
        } else if (req.method === "PATCH") {
          const columns = Object.keys(body);
          for (const c of columns) if (!types.has(c)) throw new HttpError(400, { code: "PGRST204", message: `coluna não encontrada: ${c}` });
          const record = `json_populate_record(null::${table}, $${values.push(JSON.stringify(body))}::text::json)`;
          const set = columns.map((c) => `${ident(c)} = v.${ident(c)}`).join(", ");
          sql = `update ${table} as t set ${set} from ${record} v${whereClause(params, types, values)}`;
        } else if (req.method === "DELETE") {
          sql = `delete from ${table} as t${whereClause(params, types, values)}`;
        } else throw new HttpError(405, { message: "método não suportado" });

        if (wantsRows) {
          rows = (await tx.query(`with r as (${sql} returning ${list}) select coalesce(json_agg(r), '[]')::text as j from r`, values)).rows[0].j;
          rows = JSON.parse(rows);
          total = exact ? rows.length : null;
        } else {
          const result = await tx.query(sql, values);
          rows = [];
          total = exact ? (result.affectedRows ?? 0) : null;
        }
      }
      const range = rows.length ? `${params.get("offset") ?? 0}-${Number(params.get("offset") ?? 0) + rows.length - 1}` : "*";
      const headers = { "content-range": `${range}/${total ?? "*"}` };
      if (single) {
        if (rows.length !== 1) throw new HttpError(406, { code: "PGRST116", details: `The result contains ${rows.length} rows`, message: "Cannot coerce the result to a single JSON object" });
        return { status: 200, headers, body: rows[0] };
      }
      return wantsRows ? { status: 200, headers, body: rows } : { status: 204, headers };
    });
  }

  const json = async (tx, sql, values) => JSON.parse((await tx.query(`select coalesce(json_agg(r), '[]')::text as j from (${sql}) r`, values)).rows[0].j);

  async function rpc(name, args, who) {
    const { rows } = await db.query(
      `select p.proretset, coalesce(p.proargnames, '{}') as names, t.typname, t.typtype,
              array(select format_type(x, null) from unnest(p.proargtypes) with ordinality u(x, i) order by i) as types
       from pg_proc p join pg_type t on t.oid = p.prorettype where p.oid::regproc::text in ($1, 'public.' || $1) or (p.proname = $1 and p.pronamespace = 'public'::regnamespace)`,
      [name],
    );
    const fn = rows[0];
    if (!fn) throw new HttpError(404, { code: "PGRST202", message: `função não encontrada: ${name}` });
    const values = [];
    const list = Object.entries(args).map(([key, value]) => {
      const type = fn.types[fn.names.indexOf(key)];
      if (!type) throw new HttpError(404, { code: "PGRST202", message: `argumento desconhecido: ${key}` });
      values.push(value === null || typeof value === "string" ? value : typeof value === "object" ? JSON.stringify(value) : String(value));
      return `${ident(key)} => $${values.length}::text::${type}`;
    });
    const call = `public.${ident(name)}(${list.join(", ")})`;
    return runAs(db, who, async (tx) => {
      if (fn.proretset) return { status: 200, body: await json(tx, `select * from ${call}`, values) };
      if (fn.typname === "void") {
        await tx.query(`select ${call}`, values);
        return { status: 204 };
      }
      const text = (await tx.query(`select to_json(${call})::text as j`, values)).rows[0].j;
      return { status: 200, body: text === null ? null : JSON.parse(text) };
    });
  }

  const publicUser = (u) => ({
    id: u.id, email: u.email, aud: "authenticated", role: "authenticated", app_metadata: { provider: "email" }, user_metadata: {}, identities: [],
    created_at: new Date(u.created_at ?? Date.now()).toISOString(),
  });
  const findUser = async (column, value) => (await db.query(`select id, email, created_at from auth.users where ${column} = $1`, [value])).rows[0];

  async function auth(req, url, body, who) {
    const path = url.pathname.slice("/auth/v1/".length);
    if (path === "token") {
      let user;
      if (url.searchParams.get("grant_type") === "password") {
        user = await findUser("email", String(body.email).toLowerCase());
        if (!user || passwords.get(user.id) !== body.password) throw new HttpError(400, { error_code: "invalid_credentials", msg: "Invalid login credentials" });
      } else {
        const id = refreshTokens.get(body.refresh_token);
        user = id && (await findUser("id", id));
        if (!user) throw new HttpError(400, { error_code: "refresh_token_not_found", msg: "Invalid Refresh Token" });
      }
      const refresh = randomUUID();
      refreshTokens.set(refresh, user.id);
      return { status: 200, body: { access_token: createToken(user), token_type: "bearer", expires_in: HOUR, expires_at: Math.floor(Date.now() / 1000) + HOUR, refresh_token: refresh, user: publicUser(user) } };
    }
    if (path === "logout") return { status: 204 };
    if (path === "user") {
      const user = who.userId && (await findUser("id", who.userId));
      if (!user) throw new HttpError(401, { error_code: "bad_jwt", msg: "invalid JWT" });
      if (req.method === "PUT" && body.password) passwords.set(user.id, body.password);
      return { status: 200, body: publicUser(user) };
    }
    if (path === "admin/users" && req.method === "POST") {
      if (who.role !== "service_role") throw new HttpError(403, { error_code: "not_admin", msg: "User not allowed" });
      if (await findUser("email", body.email)) throw new HttpError(422, { error_code: "email_exists", msg: "A user with this email address has already been registered" });
      const { rows } = await db.query("insert into auth.users (email) values ($1) returning id, email, created_at", [body.email]);
      passwords.set(rows[0].id, body.password);
      return { status: 200, body: publicUser(rows[0]) };
    }
    throw new HttpError(404, { msg: `não suportado no ambiente local: auth/${path}` });
  }

  function identify(req) {
    const apikey = req.headers.apikey;
    const bearer = String(req.headers.authorization ?? "").replace(/^Bearer /i, "");
    if (apikey === LOCAL_KEYS.secret) return { role: "service_role" };
    if (apikey !== LOCAL_KEYS.publishable) throw new HttpError(401, { message: "Invalid API key" });
    if (!bearer || bearer === apikey) return { role: "anon" };
    const claims = readToken(bearer);
    if (!claims) throw new HttpError(401, { code: "PGRST301", error_code: "bad_jwt", message: "JWT inválido", msg: "invalid JWT" });
    return { role: "authenticated", userId: claims.sub };
  }

  const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "content-range" };

  return createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const send = (status, headers, body) => {
      res.writeHead(status, { ...CORS, ...headers, ...(body === undefined ? {} : { "content-type": "application/json" }) });
      res.end(body === undefined || req.method === "HEAD" ? undefined : JSON.stringify(body));
    };
    try {
      if (req.method === "OPTIONS") return send(204, {});
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const text = Buffer.concat(chunks).toString();
      const body = text ? JSON.parse(text) : null;
      const who = identify(req);
      const handler = url.pathname.startsWith("/rest/v1/") ? rest : url.pathname.startsWith("/auth/v1/") ? auth : null;
      if (!handler) throw new HttpError(501, { message: "Sem suporte a arquivos no ambiente local" });
      const result = await handler(req, url, body, who);
      send(result.status, result.headers ?? {}, result.body);
    } catch (error) {
      if (error instanceof HttpError) return send(error.status, {}, error.body);
      const status = error.code === "42501" ? 403 : error.code === "23505" || error.code === "23503" ? 409 : error.code ? 400 : 500;
      if (status === 500) console.error("[supabase local]", error);
      send(status, {}, { code: error.code ?? "XX000", message: error.message, details: error.detail ?? null, hint: error.hint ?? null });
    }
  });
}
