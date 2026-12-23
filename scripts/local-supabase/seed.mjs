// Dados fictícios do ambiente local. Contas válidas só neste ambiente (127.0.0.1).
import { runAs } from "./db.mjs";

export const LOCAL_PASSWORD = "ambiente-local-123";
export const USERS = {
  owner: { id: "00000000-0000-4000-8000-000000000001", email: "dono@nass.test", name: "Dono NASS" },
  sdr: { id: "00000000-0000-4000-8000-000000000002", email: "sdr@nass.test", name: "Bia Atendimento" },
  viewer: { id: "00000000-0000-4000-8000-000000000003", email: "cliente@sorriso.test", name: "Dra. Lia (Sorriso)" },
};

const SCHEMA = {
  schemaVersion: 1,
  welcome: null,
  blocks: [
    { id: "nome", type: "name", title: "Qual é o seu nome?", required: true, properties: {} },
    { id: "fone", type: "phone", title: "Qual é o seu WhatsApp?", required: true, properties: {} },
  ],
  endings: [{ id: "fim", title: "Obrigado!" }],
  logic: [],
};

/**
 * Leads e visitas fictícios das campanhas 8001 e 8003 da Meta simulada: a mais
 * barata no CPL tem a pior qualidade. @param {import("@electric-sql/pglite").PGlite} db @param {{ sorriso: string, form: string }} ids
 */
/** Resultados das campanhas de otimização. O último item é o nome do anúncio de cada lead: [anúncio, até qual lead]. */
export const OPTIMIZER_RESULTS = [
  ["8004", "Lente de contato dental", 97, 78, 3, 40, 30, 12, 260, [["Depoimento real", 90], ["Promoção genérica", 97]]],
  ["8005", "Implante geral Brasil", 40, 6, 1, 3, 2, 0, 150, [["Implante a partir de", 40]]],
];

export async function seedCampaignResults(db, { sorriso, form }, extra = []) {
  const campaigns = [
    // [id, nome, leads, qualificados, pendentes, agendados, compareceram, convertidos, visitas]
    ["8001", "Implante dezembro", 35, 26, 3, 18, 13, 6, 90],
    ["8003", "Avaliação grátis (público aberto)", 60, 12, 6, 5, 3, 1, 240],
    ...extra,
  ];
  for (const [id, name, leads, qualified, pending, scheduled, done, won, views, ads] of campaigns) {
    await db.query(
      `with n as (select i, gen_random_uuid() id, now() - make_interval(days => 9 + i % 18) came_at from generate_series(1, $4::int) i),
       l as (insert into crm_leads (id, client_id, name, phone, source, form_id, form_title, campaign, created_at, stage_id, lost_reason, value_cents)
         select n.id, $1, 'Contato ' || $2 || '-' || n.i, '+5511' || $2 || lpad(n.i::text, 5, '0'), 'form', $10, 'Avaliação gratuita', $3, n.came_at,
           (select id from crm_stages s where s.client_id = $1 and s.name = case when n.i <= $9 then 'Convertido' when n.i <= $7 then 'Agendado' when n.i <= $5 then 'Qualificado'
             when n.i <= $5::int + $6::int then 'Novo' else 'Perdido' end),
           case when n.i > $5::int + $6::int then case when n.i % 3 = 0 then 'Sem orçamento' else 'Mora longe' end end, case when n.i <= $9 then 350000 end
         from n returning id, created_at),
       a as (insert into crm_appointments (client_id, lead_id, title, starts_at, status)
         select $1, n.id, 'Avaliação', n.came_at + interval '3 days', case when n.i <= $8 then 'done' else 'no_show' end from n where n.i <= $7)
       select 1`,
      [sorriso, id, name, leads, qualified, pending, scheduled, done, won, form],
    );
    await db.query(
      `insert into crm_lead_sources (client_id, lead_id, form_id, form_title, utm_source, utm_campaign, created_at)
       select client_id, id, form_id, form_title, 'meta', campaign, created_at from crm_leads where client_id = $1 and campaign = $2`, [sorriso, name]);
    await db.query("update crm_lead_sources set utm_id = $2 where client_id = $1 and utm_campaign = $3", [sorriso, id, name]);
    if (ads) {
      await db.query(
        `update crm_lead_sources o set utm_content = case when split_part(l.name, '-', 2)::int <= $2 then $3 else $4 end
         from crm_leads l where l.id = o.lead_id and o.utm_id = $1 and l.name like 'Contato %'`, [id, ads[0][1], ads[0][0], ads.at(-1)[0]]);
    }
    for (const [type, total] of [["view", views], ["start", Math.round((views + leads) / 2)], ["complete", leads]]) {
      await db.query(
        `insert into form_events (form_id, event_type, session_id, utm_id, utm_campaign, created_at)
         select $1, $2, 'visita-' || $3 || '-' || i, case when $2 = 'view' then $3 end, case when $2 = 'view' then $4 end, now() - make_interval(days => 9 + i % 18)
         from generate_series(1, $5::int) i`, [form, type, id, name, total]);
    }
  }
}

/** @param {import("@electric-sql/pglite").PGlite} db @param {Map<string, string>} passwords */
export async function seed(db, passwords) {
  for (const u of Object.values(USERS)) {
    await db.query("insert into auth.users (id, email) values ($1, $2)", [u.id, u.email]);
    passwords.set(u.id, LOCAL_PASSWORD);
  }
  await db.query("insert into app_admins (user_id) values ($1)", [USERS.owner.id]);
  await db.query("insert into profiles (user_id, full_name) values ($1, $2) on conflict (user_id) do update set full_name = excluded.full_name", [USERS.owner.id, USERS.owner.name]);

  const ids = await runAs(db, { role: "authenticated", userId: USERS.owner.id }, async (tx) => {
    const one = async (sql, params) => (await tx.query(sql, params)).rows[0].id;
    const nass = await one("select id from clients where kind = 'agency'");
    const sorriso = await one("insert into clients (name, slug, segment, city) values ('Clínica Sorriso', 'clinica-sorriso', 'Odontologia', 'São Paulo') returning id");
    const vida = await one("insert into clients (name, slug, segment, city) values ('Estética Vida', 'estetica-vida', 'Estética', 'Campinas') returning id");
    await tx.query("select add_member($1, $2, 'sdr', $3)", [USERS.sdr.email, USERS.sdr.name, sorriso]);
    await tx.query("select add_member($1, $2, 'client_viewer', $3)", [USERS.viewer.email, USERS.viewer.name, sorriso]);
    const form = await one(
      "insert into forms (title, slug, status, schema, published_schema, published_at, client_id) values ('Avaliação gratuita', 'avaliacao-gratuita', 'published', $1, $1, now(), $2) returning id",
      [SCHEMA, sorriso],
    );
    const lead = (client, name, company, phone, source, campaign, value) =>
      tx.query("insert into crm_leads (client_id, name, company, phone, source, campaign, value_cents) values ($1, $2, $3, $4, $5, $6, $7)", [client, name, company, phone, source, campaign, value]);
    await lead(nass, "Dr. Paulo Reis", "OdontoPrime", "+5511955550001", "prospecting", null, 250000);
    await lead(nass, "Carla Mota", "Clínica Derma+", "+5511955550002", "referral", null, 180000);
    await lead(sorriso, "João Pereira", null, "+5511955550011", "whatsapp", "implante-dez", 420000);
    await lead(sorriso, "Márcia Lima", null, "+5511955550012", "instagram", "clareamento", 90000);
    await lead(vida, "Segredo da Vida", null, "+5519955550021", "manual", "botox", 120000);
    return { nass, sorriso, vida, form };
  });

  for (const [nome, fone, campaign] of [["Ana Souza", "(11) 95555-0013", "implante-dez"], ["Rui Alves", "(11) 95555-0014", "implante-dez"]]) {
    await db.query("insert into responses (form_id, answers, metadata, status, completed_at) values ($1, $2, $3, 'completed', now())", [
      ids.form, { nome, fone }, { utm_source: "meta", utm_campaign: campaign },
    ]);
  }
  await runAs(db, { role: "service_role" }, (tx) => tx.query("select process_crm_intake()"));
  return ids;
}
