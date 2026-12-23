import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import { applyMigration, createLocalDb, migrationFiles, runAs } from "../../scripts/local-supabase/db.mjs";

/**
 * Isolamento e regras do CRM num Postgres real, com as mesmas migrações da
 * produção. Dois clientes (A e B) e um usuário de cada papel.
 */
let db: PGlite;
const U = {
  owner: "00000000-0000-4000-8000-000000000001",
  admin: "00000000-0000-4000-8000-000000000002",
  sdrA: "00000000-0000-4000-8000-00000000000a",
  sdrB: "00000000-0000-4000-8000-00000000000b",
  viewerA: "00000000-0000-4000-8000-0000000000aa",
  trafficA: "00000000-0000-4000-8000-0000000000ab",
  stranger: "00000000-0000-4000-8000-0000000000ff",
};
const id = { nass: "", a: "", b: "", leadA: "", leadB: "", leadNass: "", oldForm: "" };
const OLD_UPDATED_AT = "2026-01-02T03:04:05.000Z";

const as = <T,>(userId: string, run: (tx: Transaction) => Promise<T>) => runAs(db, { role: "authenticated", userId }, run);
const rows = async <T,>(tx: Transaction | PGlite, sql: string, params: unknown[] = []) => (await tx.query<T>(sql, params)).rows;
const createLead = (user: string, client: string, name: string, phone: string | null = null) =>
  as(user, async (tx) => (await rows<{ id: string }>(tx, "insert into crm_leads (client_id, name, phone) values ($1, $2, $3) returning id", [client, name, phone]))[0].id);

const SCHEMA = {
  blocks: [
    { id: "n", type: "name", title: "Qual é o seu nome completo?" },
    { id: "w", type: "phone", title: "WhatsApp" },
    { id: "e", type: "email", title: "E-mail" },
    { id: "c", type: "short_text", title: "Nome da clínica" },
  ],
};
async function respond(formId: string, answers: object, metadata: object = {}) {
  const [r] = await rows<{ id: string }>(
    db,
    "insert into responses (form_id, answers, metadata, status, completed_at) values ($1, $2, $3, 'completed', now()) returning id",
    [formId, answers, metadata],
  );
  return r.id;
}
const processQueue = () => runAs(db, { role: "service_role" }, async (tx) => (await rows<{ n: number }>(tx, "select process_crm_intake() n"))[0].n);

beforeAll(async () => {
  // Banco como o de produção hoje: um administrador, um formulário e uma resposta.
  db = await createLocalDb({ until: "20261225" });
  for (const [name, uid] of Object.entries(U)) await db.query("insert into auth.users (id, email) values ($1, $2)", [uid, `${name}@teste.local`]);
  await db.query("insert into app_admins (user_id) values ($1)", [U.owner]);
  const [form] = await rows<{ id: string }>(
    db,
    "insert into forms (title, slug, status, schema, published_schema, published_at, updated_at) values ('Forms nass', 'nass-company-forms', 'published', $1, $1, now(), $2) returning id",
    [SCHEMA, OLD_UPDATED_AT],
  );
  id.oldForm = form.id;
  await respond(form.id, { n: "Resposta antiga", w: "(11) 91111-1111" }, { utm_campaign: "antiga" });
  // A última fecha a leitura pública e só roda depois da publicação: tem teste próprio.
  for (const file of migrationFiles().filter((f) => f >= "20261225" && f < "20261227")) await applyMigration(db, file);

  id.nass = (await rows<{ id: string }>(db, "select id from clients where kind = 'agency'"))[0].id;
  await as(U.owner, async (tx) => {
    for (const key of ["a", "b"] as const) {
      id[key] = (await rows<{ id: string }>(tx, "insert into clients (name, slug) values ($1, $2) returning id", [`Clínica ${key}`, `clinica-${key}`]))[0].id;
    }
    await tx.query("select add_member('admin@teste.local', 'Admin', 'admin')");
    await tx.query("select add_member('sdrA@teste.local', 'SDR A', 'sdr', $1)", [id.a]);
    await tx.query("select add_member('viewerA@teste.local', 'Dona A', 'client_viewer', $1)", [id.a]);
    await tx.query("select add_member('trafficA@teste.local', 'Tráfego A', 'traffic_manager', $1)", [id.a]);
    await tx.query("select add_member('sdrB@teste.local', 'SDR B', 'sdr', $1)", [id.b]);
  });
  id.leadA = await createLead(U.sdrA, id.a, "Lead A", "(11) 98888-0001");
  id.leadB = await createLead(U.sdrB, id.b, "Lead B", "(11) 98888-0001"); // mesma pessoa, outro cliente
  id.leadNass = await createLead(U.owner, id.nass, "Clínica prospectada");
  for (const [user, client, lead] of [[U.sdrA, id.a, id.leadA], [U.sdrB, id.b, id.leadB]]) {
    await as(user, async (tx) => {
      await tx.query("insert into crm_activities (client_id, lead_id, type, body) values ($1, $2, 'note', 'segredo')", [client, lead]);
      await tx.query("insert into crm_appointments (client_id, lead_id, title, starts_at) values ($1, $2, 'Avaliação', now())", [client, lead]);
    });
  }
}, 90_000);

describe("migração sobre os dados atuais", () => {
  it("mantém dono, formulário e respostas, sem mexer em updated_at", async () => {
    expect(await rows(db, "select role from agency_members where user_id = $1", [U.owner])).toEqual([{ role: "owner" }]);
    const [form] = await rows<{ client_id: string; updated_at: Date }>(db, "select client_id, updated_at from forms where id = $1", [id.oldForm]);
    expect(form.client_id).toBe(id.nass);
    expect(form.updated_at.toISOString()).toBe(OLD_UPDATED_AT);
  });

  it("até a publicação, o código antigo ainda abre o formulário público; nada do CRM vaza", async () => {
    await runAs(db, { role: "anon" }, async (tx) => {
      expect(await rows(tx, "select slug from forms where slug = 'nass-company-forms'")).toHaveLength(1);
    });
    for (const table of ["clients", "crm_leads", "crm_activities", "crm_appointments", "crm_proposals", "crm_stages", "crm_lead_sources", "audit_log", "profiles", "agency_members", "client_members", "responses"]) {
      await expect(runAs(db, { role: "anon" }, (tx) => tx.query(`select * from ${table}`)), table).rejects.toMatchObject({ code: "42501" });
    }
  });

  it("código antigo ainda cria formulário sem informar o cliente", async () => {
    const [f] = await as(U.owner, (tx) => rows<{ client_id: string }>(tx, "insert into forms (title, slug) values ('Novo', 'novo-form') returning client_id"));
    expect(f.client_id).toBe(id.nass);
  });
});

describe("isolamento entre clientes", () => {
  // Tabelas novas com client_id entram aqui sozinhas: ninguém precisa lembrar de incluí-las.
  it("nenhuma tabela com client_id mostra dados de outro cliente", async () => {
    const tables = await rows<{ table_name: string }>(
      db,
      `select c.table_name from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
       where c.table_schema = 'public' and c.column_name = 'client_id' and t.table_type = 'BASE TABLE' order by 1`,
    );
    expect(tables.length).toBeGreaterThanOrEqual(9);
    for (const { table_name } of tables) {
      for (const user of [U.sdrA, U.viewerA, U.trafficA]) {
        const visible = await as(user, (tx) => rows<{ client_id: string }>(tx, `select distinct client_id from ${table_name}`)).catch((e) => {
          expect(e.code, table_name).toBe("42501");
          return [];
        });
        expect(visible.filter((r) => r.client_id !== id.a), `${table_name} vazou`).toEqual([]);
      }
    }
    expect(await as(U.sdrA, (tx) => rows(tx, "select name from crm_leads"))).toEqual([{ name: "Lead A" }]);
  });

  it("não altera, apaga nem cria em outro cliente", async () => {
    await as(U.sdrA, async (tx) => {
      expect((await tx.query("update crm_leads set name = 'invadido' where id = $1", [id.leadB])).affectedRows).toBe(0);
      expect((await tx.query("delete from crm_leads where id = $1", [id.leadB])).affectedRows).toBe(0);
    });
    await expect(createLead(U.sdrA, id.b, "intruso")).rejects.toMatchObject({ code: "42501" });
    await expect(createLead(U.sdrA, id.nass, "intruso")).rejects.toMatchObject({ code: "42501" });
    await expect(as(U.sdrA, (tx) => tx.query("update crm_leads set client_id = $1 where id = $2", [id.b, id.leadA]))).rejects.toMatchObject({ code: "42501" });
  });

  it("nem a agência consegue ligar dados de clientes diferentes", async () => {
    const [stageB] = await rows<{ id: string }>(db, "select id from crm_stages where client_id = $1 limit 1", [id.b]);
    await expect(as(U.owner, (tx) => tx.query("update crm_leads set stage_id = $1 where id = $2", [stageB.id, id.leadA]))).rejects.toMatchObject({ code: "23503" });
    await expect(
      as(U.owner, (tx) => tx.query("insert into crm_activities (client_id, lead_id, type, body) values ($1, $2, 'note', 'x')", [id.a, id.leadB])),
    ).rejects.toMatchObject({ code: "23503" });
  });

  it("funções também respeitam o cliente", async () => {
    await as(U.sdrA, async (tx) => {
      expect((await rows<{ slug: string }>(tx, "select slug from my_access()")).map((r) => r.slug)).toEqual(["clinica-a"]);
      expect((await rows<{ r: { total: number } }>(tx, "select crm_report($1) r", [id.b]))[0].r.total).toBe(0);
      expect((await rows<{ r: { total: number } }>(tx, "select crm_report($1) r", [id.a]))[0].r.total).toBe(1);
      expect(await rows(tx, "select * from assignable_people($1)", [id.b])).toEqual([]);
      expect(await rows(tx, "select * from list_team()")).toEqual([]);
      expect((await rows<{ full_name: string }>(tx, "select full_name from profiles")).map((r) => r.full_name)).not.toContain("SDR B");
    });
    await expect(as(U.sdrA, (tx) => tx.query("select log_crm_export($1, 1)", [id.a]))).rejects.toMatchObject({ code: "42501" });
    await expect(as(U.sdrA, (tx) => tx.query("select process_crm_intake()"))).rejects.toMatchObject({ code: "42501" });
    await expect(as(U.sdrA, (tx) => tx.query("select private.lead_from_response(gen_random_uuid())"))).rejects.toMatchObject({ code: "42501" });
  });

  it("quem não está na equipe não vê nada", async () => {
    await as(U.stranger, async (tx) => {
      expect(await rows(tx, "select * from my_access()")).toEqual([]);
      for (const t of ["clients", "crm_leads", "crm_stages", "audit_log", "forms", "responses"]) expect(await rows(tx, `select 1 from ${t}`), t).toEqual([]);
    });
  });
});

describe("papéis", () => {
  it.each(["viewerA", "trafficA"] as const)("%s só lê", async (user) => {
    await as(U[user], async (tx) => {
      expect(await rows(tx, "select 1 from crm_leads")).toHaveLength(1);
      expect((await tx.query("update crm_leads set name = 'x'")).affectedRows).toBe(0);
    });
    await expect(createLead(U[user], id.a, "x")).rejects.toMatchObject({ code: "42501" });
  });

  it("SDR não acessa formulários, respostas, equipe nem auditoria", async () => {
    await as(U.sdrA, async (tx) => {
      for (const t of ["forms", "responses", "audit_log"]) expect(await rows(tx, `select 1 from ${t}`), t).toEqual([]);
    });
    await expect(as(U.sdrA, (tx) => tx.query("select add_member('stranger@teste.local', 'X', 'sdr', $1)", [id.a]))).rejects.toMatchObject({ code: "42501" });
  });

  it("ninguém se promove: tabelas de papéis não aceitam escrita e admin não cria dono", async () => {
    for (const sql of ["insert into agency_members values ($1, 'owner')", "insert into app_admins values ($1)"]) {
      await expect(as(U.sdrA, (tx) => tx.query(sql, [U.sdrA]))).rejects.toMatchObject({ code: "42501" });
    }
    await expect(as(U.admin, (tx) => tx.query("select add_member('stranger@teste.local', 'X', 'owner')"))).rejects.toMatchObject({ code: "42501" });
    await expect(as(U.admin, (tx) => tx.query("select remove_member($1)", [U.owner]))).rejects.toMatchObject({ code: "42501" });
    await expect(as(U.owner, (tx) => tx.query("select add_member('stranger@teste.local', 'X', 'client_viewer', $1)", [id.nass]))).rejects.toMatchObject({ code: "22023" });
    await expect(as(U.owner, (tx) => tx.query("select remove_member($1)", [U.owner]))).rejects.toMatchObject({ code: "42501" });
  });

  it("cliente arquivado some para quem é só daquele cliente", async () => {
    await as(U.owner, (tx) => tx.query("update clients set status = 'archived' where id = $1", [id.b]));
    expect(await as(U.sdrB, (tx) => rows(tx, "select 1 from crm_leads"))).toEqual([]);
    await as(U.owner, (tx) => tx.query("update clients set status = 'active' where id = $1", [id.b]));
  });
});

describe("regras do funil", () => {
  it("normaliza telefone, registra histórico e fecha a oportunidade", async () => {
    const lead = await createLead(U.sdrA, id.a, "Funil", "11 97777-0000");
    await as(U.sdrA, async (tx) => {
      const [lost] = await rows<{ id: string }>(tx, "select id from crm_stages where kind = 'lost'");
      await tx.query("update crm_leads set stage_id = $1, lost_reason = 'Preço' where id = $2", [lost.id, lead]);
      const [row] = await rows<{ phone: string; closed_at: Date | null }>(tx, "select phone, closed_at from crm_leads where id = $1", [lead]);
      expect(row.phone).toBe("+5511977770000");
      expect(row.closed_at).not.toBeNull();
      expect(await rows(tx, "select type, body, meta from crm_activities where lead_id = $1 and type = 'stage_change'", [lead])).toEqual([
        { type: "stage_change", body: "Preço", meta: { from: "Novo", to: "Perdido" } },
      ]);
    });
  });

  it("histórico não pode ser alterado nem forjado", async () => {
    await expect(as(U.owner, (tx) => tx.query("update crm_activities set body = 'x'"))).rejects.toMatchObject({ code: "42501" });
    await expect(as(U.owner, (tx) => tx.query("delete from crm_activities"))).rejects.toMatchObject({ code: "42501" });
    await expect(
      as(U.sdrA, (tx) => tx.query("insert into crm_activities (client_id, lead_id, type, body) values ($1, $2, 'stage_change', 'x')", [id.a, id.leadA])),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("recusa telefone repetido no mesmo cliente e responsável de fora", async () => {
    await expect(createLead(U.sdrA, id.a, "Repetido", "+55 11 98888-0001")).rejects.toMatchObject({ code: "23505" });
    await expect(as(U.owner, (tx) => tx.query("update crm_leads set owner_id = $1 where id = $2", [U.sdrB, id.leadA]))).rejects.toMatchObject({ code: "22023" });
    await as(U.owner, (tx) => tx.query("update crm_leads set owner_id = $1 where id = $2", [U.sdrA, id.leadA]));
  });

  it("propostas só no comercial da NASS; converter cria o cliente com funil próprio", async () => {
    const proposal = "insert into crm_proposals (client_id, lead_id, title, amount_cents) values ($1, $2, 'Gestão de tráfego', 150000)";
    await expect(as(U.owner, (tx) => tx.query(proposal, [id.a, id.leadA]))).rejects.toMatchObject({ code: "42501" });
    await expect(as(U.sdrA, (tx) => tx.query("select convert_lead_to_client($1, 'x-y')", [id.leadNass]))).rejects.toMatchObject({ code: "42501" });
    await as(U.owner, async (tx) => {
      await tx.query(proposal, [id.nass, id.leadNass]);
      const [{ client }] = await rows<{ client: string }>(tx, "select convert_lead_to_client($1, 'clinica-prospectada') client", [id.leadNass]);
      expect((await rows(tx, "select 1 from crm_stages where client_id = $1", [client])).length).toBe(6);
    });
    await expect(as(U.owner, (tx) => tx.query("select convert_lead_to_client($1, 'outra')", [id.leadNass]))).rejects.toMatchObject({ code: "22023" });
  });
});

describe("resposta do formulário vira lead", () => {
  it("processa a fila, cria com origem e não duplica a mesma pessoa", async () => {
    expect(await processQueue()).toBe(1); // resposta que já existia antes do CRM
    const [formA] = await as(U.owner, (tx) =>
      rows<{ id: string }>(tx, "insert into forms (title, slug, client_id, schema) values ('Avaliação', 'avaliacao-a', $1, $2) returning id", [id.a, SCHEMA]),
    );
    await respond(formA.id, { n: "Maria", w: "(21) 96666-0000", e: "MARIA@x.com", c: "Sorriso" }, { utm_campaign: "implante-dez", utm_source: "facebook" });
    await respond(formA.id, { n: "Outro nome", w: "21966660000" }, { utm_campaign: "remarketing" });
    expect(await processQueue()).toBe(2);
    expect(await processQueue()).toBe(0);

    await as(U.sdrA, async (tx) => {
      const leads = await rows<{ id: string }>(tx, "select id, name, company, email, source, campaign, form_title from crm_leads where phone = '+5521966660000'");
      expect(leads).toEqual([
        { id: leads[0].id, name: "Maria", company: "Sorriso", email: "maria@x.com", source: "form", campaign: "implante-dez", form_title: "Avaliação" },
      ]);
      const sources = await rows<{ utm_campaign: string }>(tx, "select utm_campaign from crm_lead_sources where lead_id = $1 order by created_at", [leads[0].id]);
      expect(sources.map((s) => s.utm_campaign).sort()).toEqual(["implante-dez", "remarketing"]);
    });
    expect(await as(U.sdrB, (tx) => rows(tx, "select 1 from crm_leads where phone = '+5521966660000'"))).toEqual([]);
  });

  it("uma falha não perde a resposta: fica na fila e a nova tentativa funciona", async () => {
    await db.exec("alter table crm_leads add constraint falha_teste check (name <> 'Quebra')");
    const response = await respond(id.oldForm, { n: "Quebra", w: "11955550000" });
    expect(await processQueue()).toBe(0);
    expect(await rows(db, "select 1 from responses where id = $1", [response])).toHaveLength(1);
    expect(await as(U.owner, (tx) => rows(tx, "select response_id, attempts from crm_intake_failures()"))).toEqual([{ response_id: response, attempts: 1 }]);
    expect(await as(U.sdrA, (tx) => rows(tx, "select * from crm_intake_failures()"))).toEqual([]);
    await db.exec("alter table crm_leads drop constraint falha_teste");
    expect((await as(U.owner, (tx) => rows<{ n: number }>(tx, "select retry_crm_intake() n")))[0].n).toBe(1);
  });

  it("respostas estranhas não travam a fila", async () => {
    await respond(id.oldForm, { n: "   ", w: "123", e: null });
    await respond(id.oldForm, { n: ["lista"], w: { a: 1 } });
    expect(await processQueue()).toBe(2);
  });
});

describe("auditoria", () => {
  it("registra quem fez, sem copiar dados pessoais, e não pode ser alterada", async () => {
    await as(U.sdrA, (tx) => tx.query("update crm_leads set name = 'Nome Secreto', value_cents = 5000 where id = $1", [id.leadA]));
    await as(U.owner, async (tx) => {
      const [entry] = await rows<{ actor_id: string; client_id: string; changes: Record<string, unknown> }>(
        tx,
        "select actor_id, client_id, changes from audit_log where entity = 'crm_leads' and entity_id = $1 order by id desc limit 1",
        [id.leadA],
      );
      expect(entry).toEqual({ actor_id: U.sdrA, client_id: id.a, changes: { name: "(alterado)", value_cents: { de: null, para: 5000 } } });
      expect(JSON.stringify(await rows(tx, "select changes from audit_log"))).not.toMatch(/Secreto|98888|@x\.com/);
    });
    for (const sql of ["update audit_log set action = 'x'", "delete from audit_log", "insert into audit_log (action, entity) values ('x', 'y')"]) {
      await expect(as(U.owner, (tx) => tx.query(sql))).rejects.toMatchObject({ code: "42501" });
    }
  });
});

// Fica por último: muda o banco compartilhado pelos testes acima.
describe("depois da publicação", () => {
  it("o público não lista mais formulários e o servidor continua lendo", async () => {
    await applyMigration(db, migrationFiles().find((f) => f.startsWith("20261227"))!);
    await applyMigration(db, "20261228000000_server_grants.sql");
    await expect(runAs(db, { role: "anon" }, (tx) => tx.query("select slug from forms"))).rejects.toMatchObject({ code: "42501" });
    const read = await runAs(db, { role: "service_role" }, (tx) => rows(tx, "select slug from forms where slug = 'nass-company-forms'"));
    expect(read).toHaveLength(1);
  });
});
