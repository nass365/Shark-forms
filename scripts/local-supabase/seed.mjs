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
