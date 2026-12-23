import "server-only";
import { createAdminClient, getSecretKey } from "@/lib/supabase/admin";
import type { Json, ProspectMessageRow, ProspectRow } from "@/types/database";
import { emailConfig, placesConfig, PRIVACY_PATH, siteUrl, whatsappConfig } from "./config";
import { ownText, readIntent, type Intent } from "./intent";
import { searchAt, type Answers } from "./model";
import { searchPlaces, type Place } from "./places";
import { plan, qualify } from "./qualify";
import { bookingToken, freeSlots, offerSlots, readBookingToken } from "./schedule";
import { firstMessage, followUp, respond, type Patch } from "./sdr";
import { sendMessage, type SendResult } from "./send";
import { visitSite, type SiteResult } from "./site";

type Db = ReturnType<typeof createAdminClient>;
const linkSecret = () => process.env.FORM_TOKEN_SECRET?.trim() || getSecretKey()!;
export const bookingUrl = (id: string) => `${siteUrl()}/agendar/${bookingToken(id, linkSecret())}`;
export const prospectFromToken = (token: string) => readBookingToken(token, linkSecret());
const privacyUrl = () => `${siteUrl()}${PRIVACY_PATH}`;

export async function loadSettings(db: Db) {
  const { data, error } = await db.from("prospecting_settings").select("*").single();
  if (error) throw error;
  return data;
}
type Settings = Awaited<ReturnType<typeof loadSettings>>;

async function freeNow(db: Db, settings: Settings) {
  const { data, error } = await db.rpc("prospect_busy");
  if (error) throw error;
  return freeSlots(settings, data);
}
export async function bookingOptions(id: string) {
  const db = createAdminClient();
  const [{ data: prospect, error }, settings] = await Promise.all([db.from("prospects").select("id, name, status").eq("id", id).maybeSingle(), loadSettings(db)]);
  if (error) throw error;
  if (!prospect || settings.stopped_at || !["qualified", "talking", "human", "meeting", "lost"].includes(prospect.status)) return null;
  return { name: prospect.name, sender: settings.sender_name, minutes: settings.meeting_minutes, slots: await freeNow(db, settings) };
}

/* ------------------------------------------------- Researcher → Strategist */
const VISIT_LIMIT = 15_000;
async function study(db: Db, id: string, place: Place, settings: Settings): Promise<string | null> {
  const timeout = new Promise<SiteResult>((resolve) => setTimeout(() => resolve({ ok: false, status: "unreachable", why: "O site demorou demais" }), VISIT_LIMIT).unref());
  const visit = await Promise.race([visitSite(place.site!), timeout]);
  let payload: Record<string, unknown>;
  if (!visit.ok) payload = { status: visit.status, why: visit.why };
  else {
    const { site } = visit;
    const q = qualify(site, settings.min_score);
    payload = q.ok
      ? { status: "qualified", name: site.name, domain: site.domain, site_url: site.siteUrl, phone: site.phone, email: site.email, instagram: site.instagram, signals: site.signals, score: q.score, tier: q.tier, reasons: q.reasons,
          strategy: plan(site, settings, privacyUrl()), notes: `Prospecção: nota ${q.score}, grupo ${q.tier}.\nSite: ${site.siteUrl}\n${q.reasons.map((r) => `- ${r.text}`).join("\n")}` }
      : { status: "rejected", score: q.score, tier: q.tier, reasons: q.reasons, why: q.why };
  }
  const { data, error } = await db.rpc("prospect_save_research", { p_id: id, p: payload as Json });
  if (error) { console.error("[prospecção] gravação", error.code, error.message); return null; }
  return data;
}

/** Pesquisa até bater a meta, o limite de chamadas ou o tempo. */
export async function research(startLimitMs = 25_000): Promise<{ searches: number; found: number; qualified: number; stopped: string }> {
  const total = { searches: 0, found: 0, qualified: 0, stopped: "Limite ou meta do dia" };
  if (!placesConfig()) return { ...total, stopped: "Falta GOOGLE_PLACES_API_KEY na hospedagem" };
  const db = createAdminClient();
  const started = Date.now();
  for (;;) {
    const settings = await loadSettings(db);
    const query = searchAt(settings.search_cursor, settings.ufs);
    let token: string | undefined;
    for (let page = 1; page <= 3; page++) {
      if (Date.now() - started > startLimitMs) return { ...total, stopped: "Tempo da rodada" };
      const { data: search, error } = await db.rpc("prospect_claim_search", { p_term: query.term, p_city: query.city, p_uf: query.uf, p_page: page });
      if (error) throw error;
      if (search === null) return total;
      total.searches++;
      const result = await searchPlaces(query, token);
      const { data: added, error: registerError } = await db.rpc("prospect_register", { p_search: search, p_places: result.places.map((p) => ({ id: p.id, site: p.site !== null })) });
      if (registerError) throw registerError;
      total.found += added.length;
      const queue = added.map((a) => ({ id: a.id, place: result.places.find((p) => p.id === a.place_id)! })).filter((x) => x.place.site);
      await Promise.all(Array.from({ length: 10 }, async () => {
        for (let item = queue.shift(); item; item = queue.shift()) if ((await study(db, item.id, item.place, settings)) === "qualified") total.qualified++;
      }));
      token = result.next;
      if (!token) break;
    }
  }
}

/* ------------------------------------------------------------------- SDR */
type Message = Pick<ProspectMessageRow, "id" | "channel" | "body" | "intent">;
const intentOf = (m: Message, pending: string | null): Intent => (/^\[[^\]]+\]$/.test(m.body) ? "media" : readIntent(m.body, pending));

/** Várias mensagens seguidas viram uma resposta só. Pedido para parar vence tudo. */
function pick(messages: Message[], pending: string | null): { intent: Intent; message: Message } {
  const read = messages.map((message) => ({ message, intent: intentOf(message, pending) }));
  for (const first of ["opt_out", "legal", "wants_human", "not_interested"] as const) {
    const hit = read.find((r) => r.intent === first);
    if (hit) return hit;
  }
  return read.findLast((r) => !["greeting", "unknown"].includes(r.intent)) ?? read.at(-1)!;
}

export async function handleProspect(id: string): Promise<void> {
  const db = createAdminClient();
  for (let attempt = 0; attempt < 4; attempt++) {
    const [{ data: prospect, error }, { data: waiting, error: waitingError }, { data: recent, error: recentError }, settings] = await Promise.all([
      db.from("prospects").select("*").eq("id", id).single(),
      db.from("prospect_messages").select("id, channel, body, intent").eq("prospect_id", id).eq("direction", "in").is("handled_at", null).order("created_at"),
      db.from("prospect_messages").select("intent").eq("prospect_id", id).eq("direction", "in").order("created_at", { ascending: false }).limit(5),
      loadSettings(db),
    ]);
    if (error ?? waitingError ?? recentError) throw error ?? waitingError ?? recentError;
    if (!waiting?.length) return;
    const answers = prospect.answers as Answers & { offered?: number[] };
    const { intent, message } = pick(waiting, prospect.pending);
    const channel = message.channel as "whatsapp" | "email";
    const apply = async (patch: Patch) => {
      // A mensagem interpretada por último: é ela que leva a mudança de estado.
      for (const m of [...waiting.filter((m) => m.id !== message.id), message]) {
        const { error: applyError } = await db.rpc("prospect_apply", { p_message: m.id, p_intent: m.id === message.id ? intent : intentOf(m, prospect.pending), p: (m.id === message.id ? patch : {}) as Json });
        if (applyError) throw applyError;
      }
    };

    // Conversa com uma pessoa: o agente só registra, mas obedece ao pedido de parar.
    if (!["talking", "meeting"].includes(prospect.status)) {
      await apply(intent === "opt_out" ? { status: "opted_out" } : {});
      if (intent === "opt_out" && prospect.status !== "opted_out") await sendMessage(prospect, channel, "optout", respond("opt_out", "", { privacyUrl: privacyUrl() } as never).reply!);
      return;
    }
    const slots = offerSlots(await freeNow(db, settings));
    const seen = (recent ?? []).filter((r) => r.intent);
    const context = {
      sender: settings.sender_name, offer: settings.offer, clinic: prospect.name ?? "clínica", privacyUrl: privacyUrl(), bookingUrl: bookingUrl(id), pending: prospect.pending, answers, slots,
      offered: answers.offered ?? [], source: prospect.source, unknowns: seen[0]?.intent === "unknown" ? 1 : 0,
    };
    let turn = respond(intent, ownText(message.body), context);

    if (turn.patch.status === "opted_out") {
      await apply(turn.patch);
      await sendMessage(prospect, channel, "optout", turn.reply!);
      return;
    }
    if (turn.book) {
      const { error: bookError } = await db.rpc("agent_book", { p_id: id, p_starts_at: new Date(turn.book).toISOString() });
      if (bookError?.code === "42501") {
        await apply({ status: "human", why: `Quer marcar reunião: ${bookError.message}` });
        return;
      }
      if (bookError) {
        if (bookError.code !== "22023") throw bookError;
        turn = respond("schedule", "", context);
        turn = { ...turn, reply: turn.reply?.replace("Ótimo!", "Esse horário acabou de ser ocupado.") ?? null };
      }
    }
    const sent: SendResult = turn.reply ? await sendMessage(prospect, channel, "reply", turn.reply, { replyTo: message.id }) : { status: "sent", error: null };
    if (sent.error === "Há uma mensagem sem confirmação" && attempt < 3) {
      // Outra resposta desta conversa está saindo agora: espera e lê tudo de novo.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      continue;
    }
    await apply(sent.status === "sent" || sent.error === "Já respondida" || turn.patch.status ? turn.patch : { status: "human", why: `Resposta não enviada: ${sent.error}` });
    return;
  }
}

/** Primeira mensagem depois da autorização por telefone. */
export async function sendFirst(id: string, channel: "whatsapp" | "email"): Promise<SendResult> {
  const db = createAdminClient();
  const [{ data: prospect, error }, settings] = await Promise.all([db.from("prospects").select("*").eq("id", id).single(), loadSettings(db)]);
  if (error) throw error;
  return sendMessage(prospect, channel, "first", firstMessage({ sender: settings.sender_name, offer: settings.offer, clinic: prospect.name ?? "clínica", privacyUrl: privacyUrl() }));
}

/** Envia o que já foi autorizado por telefone e ainda não saiu. */
export async function outreach(): Promise<number> {
  const db = createAdminClient();
  const settings = await loadSettings(db);
  if (!settings.enabled || settings.stopped_at || (!emailConfig() && !whatsappConfig())) return 0;
  const { data: permits, error } = await db.from("contact_permissions").select("prospect_id, channel").eq("basis", "consent").is("revoked_at", null).order("created_at", { ascending: false }).limit(300);
  if (error) throw error;
  if (!permits.length) return 0;
  const ids = [...new Set(permits.map((p) => p.prospect_id))];
  const [{ data: prospects, error: e1 }, { data: messages, error: e2 }] = await Promise.all([
    db.from("prospects").select("*").in("id", ids).eq("status", "talking"),
    db.from("prospect_messages").select("prospect_id, channel, kind, direction, created_at").in("prospect_id", ids).in("kind", ["first", "followup", "inbound"]),
  ]);
  if (e1 ?? e2) throw e1 ?? e2;
  let count = 0;
  for (const prospect of prospects as ProspectRow[]) {
    const mine = messages!.filter((m) => m.prospect_id === prospect.id);
    const channel = permits.find((p) => p.prospect_id === prospect.id)!.channel as "whatsapp" | "email";
    const first = mine.find((m) => m.kind === "first");
    let result: SendResult | null = null;
    if (!first) result = mine.some((m) => m.direction === "in") ? null : await sendFirst(prospect.id, channel);
    // Um lembrete só, e só por e-mail: no WhatsApp exigiria outro modelo pago.
    else if (channel === "email" && !mine.some((m) => m.kind !== "first") && Date.parse(first.created_at) < Date.now() - 3 * 86_400_000) {
      result = await sendMessage(prospect, "email", "followup", followUp({ sender: settings.sender_name, clinic: prospect.name ?? "clínica", bookingUrl: bookingUrl(prospect.id) }));
    }
    if (result?.status === "sent") count++;
    if (count >= 10) break;
  }
  return count;
}

/** Enquanto a resposta espera aprovação: pedido para parar não espera ninguém. */
export async function honorOptOut(id: string): Promise<void> {
  const { data, error } = await createAdminClient().from("prospect_messages").select("id, channel, body, intent").eq("prospect_id", id).eq("direction", "in").is("handled_at", null);
  if (error) throw error;
  if (data.some((m) => intentOf(m, null) === "opt_out")) await handleProspect(id);
}
