import { beforeEach, describe, expect, it, vi } from "vitest";
import { createBlock } from "@/lib/form-schema/factory";
import { emptyFormSchema, formSchemaSchema, type FormSchema } from "@/lib/form-schema/schema";
import { createRule } from "@/lib/form-schema/factory";

/** Garante que o formulário do teste é um schema válido (como o publicado). */
const schemaParse = (s: FormSchema) => formSchemaSchema.parse(s);

/* -----------------------------------------------------------------------
 * Banco simulado em memória com a parte da API do supabase-js usada pelo
 * endpoint público de respostas. Reproduz o índice único (form_id, session_id).
 * --------------------------------------------------------------------- */

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = { responses: [], form_events: [] };
let idSeq = 0;

function readPath(row: Row, column: string): unknown {
  const [col, key] = column.split("->>");
  const value = row[col];
  return key ? (value as Record<string, unknown> | null)?.[key] : value;
}

function query(table: string) {
  const filters: ((r: Row) => boolean)[] = [];
  let op: { kind: "select" | "insert" | "update" | "upsert"; payload?: Row; head?: boolean; count?: boolean } = { kind: "select" };

  const run = () => {
    const rows = tables[table];
    const matches = () => rows.filter((r) => filters.every((f) => f(r)));
    if (op.kind === "insert") {
      const row = op.payload!;
      if (table === "responses" && rows.some((r) => r.form_id === row.form_id && r.session_id === row.session_id)) {
        return { data: null, error: { code: "23505", message: "duplicate" } };
      }
      const now = new Date().toISOString();
      const inserted = { id: `resp-${++idSeq}`, created_at: now, updated_at: now, ...row };
      rows.push(inserted);
      return { data: [inserted], error: null };
    }
    if (op.kind === "upsert") {
      const row = op.payload!;
      const exists = rows.some((r) => r.form_id === row.form_id && r.session_id === row.session_id && r.event_type === row.event_type);
      if (!exists) rows.push({ ...row });
      return { data: null, error: null };
    }
    if (op.kind === "update") {
      const found = matches();
      for (const r of found) Object.assign(r, op.payload, { updated_at: new Date().toISOString() });
      return { data: found, error: null };
    }
    const found = matches();
    return { data: op.head ? null : found, count: op.count ? found.length : null, error: null };
  };

  const builder = {
    select(_cols?: string, opts?: { count?: string; head?: boolean }) {
      if (op.kind === "select") op = { kind: "select", head: opts?.head, count: !!opts?.count };
      return builder;
    },
    insert(payload: Row) {
      op = { kind: "insert", payload };
      return builder;
    },
    update(payload: Row) {
      op = { kind: "update", payload };
      return builder;
    },
    upsert(payload: Row) {
      op = { kind: "upsert", payload };
      return builder;
    },
    eq(column: string, value: unknown) {
      filters.push((r) => readPath(r, column) === value);
      return builder;
    },
    gte(column: string, value: string) {
      filters.push((r) => String(readPath(r, column) ?? "") >= value);
      return builder;
    },
    maybeSingle: async () => {
      const result = run();
      const data = Array.isArray(result.data) ? (result.data[0] ?? null) : result.data;
      return { data, error: result.error };
    },
    single: async () => {
      const result = run();
      const data = Array.isArray(result.data) ? (result.data[0] ?? null) : result.data;
      return { data, error: result.error };
    },
    then(resolve: (v: unknown) => void, reject: (e: unknown) => void) {
      try {
        resolve(run());
      } catch (e) {
        reject(e);
      }
    },
  };
  return builder;
}

const fakeDb = { from: (table: string) => query(table) };

/* ----------------------------------------------------------- formulário */

const FORM_ID = "11111111-1111-4111-8111-111111111111";

function buildSchema(): FormSchema {
  const schema = emptyFormSchema();
  const name = createBlock("short_text");
  name.title = "Nome";
  name.required = true;
  const likes = createBlock("yes_no");
  likes.title = "Gostou?";
  likes.required = true;
  const why = createBlock("long_text");
  why.title = "Por que não?";
  why.required = true;
  schema.blocks = [name, likes, why];
  schema.endings = [{ id: "end_ok", title: "Obrigado!", imageUrl: null, redirectUrl: null }];
  // Se gostou, pula "Por que não?" e encerra.
  const rule = createRule(likes.id, likes.id, { type: "jump_to_ending", to: "end_ok" });
  rule.conditions.items[0] = { blockId: likes.id, operator: "equals", value: true };
  schema.logic = [rule];
  return schemaParse(schema);
}

const schema = buildSchema();
const [nameBlock, likesBlock, whyBlock] = schema.blocks;

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb, getSecretKey: () => "test-secret-key" }));
vi.mock("@/lib/public-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/public-api")>();
  return {
    ...actual,
    findPublishedForm: async (slug: string) => (slug === "pesquisa" ? { id: FORM_ID, published_schema: schema } : null),
  };
});

const processIntake = vi.fn();
vi.mock("@/modules/crm/intake", () => ({ processIntakeAfterResponse: () => processIntake() }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: async () => true }));

const { POST } = await import("@/app/api/public/forms/[slug]/responses/route");
const { issueFormToken } = await import("@/lib/form-token");

function send(body: Record<string, unknown>, slug = "pesquisa", ip = "203.0.113.7") {
  return POST(
    new Request(`http://localhost/api/public/forms/${slug}/responses`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": ip, "user-agent": "vitest" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ slug }) },
  );
}

/** Token emitido "há 10 s": passa pelo tempo mínimo de preenchimento. */
const oldToken = () => issueFormToken(FORM_ID, Date.now() - 10_000);

beforeEach(() => {
  tables.responses = [];
  tables.form_events = [];
});

describe("Fluxo público de respostas", () => {
  it("salva parcial, conclui e registra data, status e evento", async () => {
    const token = oldToken();
    const partial = await send({ sessionId: "sessao-aaaa-1", status: "in_progress", token, answers: { [nameBlock.id]: "Ana" } });
    expect(partial.status).toBe(200);
    expect(tables.responses).toHaveLength(1);
    expect(tables.responses[0]).toMatchObject({ form_id: FORM_ID, status: "in_progress", completed_at: null });

    const done = await send({
      sessionId: "sessao-aaaa-1",
      status: "completed",
      token,
      answers: { [nameBlock.id]: "Ana", [likesBlock.id]: true },
    });
    expect(done.status).toBe(200);
    expect(tables.responses).toHaveLength(1);
    const row = tables.responses[0];
    expect(row.status).toBe("completed");
    expect(typeof row.completed_at).toBe("string");
    expect(row.answers).toEqual({ [nameBlock.id]: "Ana", [likesBlock.id]: true });
    expect((row.metadata as Record<string, unknown>).ip_hash).toMatch(/^[0-9a-f]{24}$/);
    expect(JSON.stringify(row.metadata)).not.toContain("203.0.113.7");
    expect(tables.form_events).toEqual([{ form_id: FORM_ID, session_id: "sessao-aaaa-1", event_type: "complete" }]);
  });

  it("aplica a lógica condicional na validação: caminho 'não' exige a pergunta extra", async () => {
    const token = oldToken();
    const missing = await send({
      sessionId: "sessao-bbbb-2",
      status: "completed",
      token,
      answers: { [nameBlock.id]: "Bia", [likesBlock.id]: false },
    });
    expect(missing.status).toBe(422);
    const body = await missing.json();
    expect(Object.keys(body.details)).toContain(whyBlock.id);

    const ok = await send({
      sessionId: "sessao-bbbb-2",
      status: "completed",
      token,
      answers: { [nameBlock.id]: "Bia", [likesBlock.id]: false, [whyBlock.id]: "Demorado" },
    });
    expect(ok.status).toBe(200);
  });

  it("ignora reenvio acidental: mesma sessão concluída não duplica nem altera", async () => {
    const token = oldToken();
    const answers = { [nameBlock.id]: "Caio", [likesBlock.id]: true };
    const first = await send({ sessionId: "sessao-cccc-3", status: "completed", token, answers });
    const second = await send({ sessionId: "sessao-cccc-3", status: "completed", token, answers: { ...answers, [nameBlock.id]: "Outro" } });
    const late = await send({ sessionId: "sessao-cccc-3", status: "in_progress", token, answers: { [nameBlock.id]: "Atrasado" } });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect((await second.json()).duplicate).toBe(true);
    expect(late.status).toBe(200);
    expect(tables.responses).toHaveLength(1);
    expect(tables.responses[0]).toMatchObject({ status: "completed", answers });
  });

  it("dois envios simultâneos da mesma sessão geram uma única resposta", async () => {
    const token = oldToken();
    const answers = { [nameBlock.id]: "Duda", [likesBlock.id]: true };
    const [a, b] = await Promise.all([
      send({ sessionId: "sessao-dddd-4", status: "completed", token, answers }),
      send({ sessionId: "sessao-dddd-4", status: "completed", token, answers }),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(tables.responses).toHaveLength(1);
  });

  it("rejeita respostas inválidas e campos desconhecidos não entram no banco", async () => {
    const res = await send({
      sessionId: "sessao-eeee-5",
      status: "completed",
      token: oldToken(),
      answers: { [nameBlock.id]: "Eva", [likesBlock.id]: "talvez" },
    });
    expect(res.status).toBe(422);
    expect(tables.responses).toHaveLength(0);
  });

  it("anti-spam: sem token, token adulterado, honeypot e envio rápido demais", async () => {
    const answers = { [nameBlock.id]: "Robô", [likesBlock.id]: true };

    const noToken = await send({ sessionId: "sessao-ffff-6", status: "completed", answers });
    expect(noToken.status).toBe(403);

    const forged = await send({ sessionId: "sessao-ffff-6", status: "completed", token: `${Date.now() - 10_000}.assinaturafalsa`, answers });
    expect(forged.status).toBe(403);

    const otherForm = await send({
      sessionId: "sessao-ffff-6",
      status: "completed",
      token: issueFormToken("22222222-2222-4222-8222-222222222222", Date.now() - 10_000),
      answers,
    });
    expect(otherForm.status).toBe(403);

    const honeypot = await send({ sessionId: "sessao-ffff-6", status: "completed", token: oldToken(), website: "http://spam", answers });
    expect(honeypot.status).toBe(200); // finge sucesso para o robô
    expect(tables.responses).toHaveLength(0);

    const tooFast = await send({ sessionId: "sessao-ffff-6", status: "completed", token: issueFormToken(FORM_ID), answers });
    expect(tooFast.status).toBe(429);
    expect(tables.responses).toHaveLength(0);
  });

  it("limita respostas concluídas por IP e por formulário", async () => {
    const answers = { [nameBlock.id]: "Fã", [likesBlock.id]: true };
    for (let i = 0; i < 10; i++) {
      const res = await send({ sessionId: `sessao-limite-${i}`, status: "completed", token: oldToken(), answers }, "pesquisa", "198.51.100.9");
      expect(res.status).toBe(200);
    }
    const blocked = await send({ sessionId: "sessao-limite-x", status: "completed", token: oldToken(), answers }, "pesquisa", "198.51.100.9");
    expect(blocked.status).toBe(429);
    const otherIp = await send({ sessionId: "sessao-limite-y", status: "completed", token: oldToken(), answers }, "pesquisa", "198.51.100.10");
    expect(otherIp.status).toBe(200);
  });

  it("formulário inexistente ou despublicado responde 404", async () => {
    const res = await send({ sessionId: "sessao-gggg-7", status: "completed", token: oldToken(), answers: {} }, "nao-existe");
    expect(res.status).toBe(404);
  });
});
