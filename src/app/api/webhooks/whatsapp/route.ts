import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { whatsappConfig } from "@/modules/prospecting/config";
import { handleProspect } from "@/modules/prospecting/run";
import { validWhatsappSignature } from "@/modules/prospecting/send";

export const maxDuration = 60;

/** Verificação do endereço, feita pela Meta ao cadastrar o webhook. */
export function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const config = whatsappConfig();
  if (!config || params.get("hub.mode") !== "subscribe" || params.get("hub.verify_token") !== config.verifyToken) return new Response("Não encontrado", { status: 404 });
  return new Response(params.get("hub.challenge") ?? "", { headers: { "Content-Type": "text/plain" } });
}

type Payload = { entry?: { changes?: { value?: {
  metadata?: { phone_number_id?: string }; contacts?: { wa_id?: string; profile?: { name?: string } }[];
  messages?: { id?: string; from?: string; type?: string; text?: { body?: string }; button?: { text?: string }; interactive?: { button_reply?: { title?: string } } }[];
  statuses?: { id?: string; status?: string; errors?: { code?: number }[] }[];
} }[] }[] };

/** Grava e responde logo; a resposta do agente sai depois. O que falhar fica para a rotina. */
export async function POST(request: Request) {
  const config = whatsappConfig();
  if (!config) return new Response("Não encontrado", { status: 404 });
  if (Number(request.headers.get("content-length") ?? 0) > 1_000_000) return new Response("grande demais", { status: 413 });
  const raw = await request.text();
  if (!validWhatsappSignature(raw, request.headers.get("x-hub-signature-256"), config.appSecret)) return new Response("assinatura inválida", { status: 401 });

  const db = createAdminClient();
  const touched = new Set<string>();
  for (const value of ((JSON.parse(raw) as Payload).entry ?? []).flatMap((e) => e.changes ?? []).map((c) => c.value)) {
    if (value?.metadata?.phone_number_id !== config.phoneId) continue;
    for (const s of value.statuses ?? []) {
      if (!s.id || !["sent", "delivered", "read", "failed"].includes(s.status ?? "")) continue;
      const { error } = await db.rpc("prospect_delivery", { p_external_id: s.id, p_status: s.status!, ...(s.errors?.[0]?.code ? { p_error: `Código ${s.errors[0].code}` } : {}) });
      if (error) return new Response("tente de novo", { status: 500 });
    }
    for (const m of value.messages ?? []) {
      // Reação não é mensagem. Sem telefone (só identificador da Meta) não há como localizar a clínica.
      if (!m.id || !m.from || m.type === "reaction") continue;
      const body = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? `[${m.type ?? "arquivo"}]`;
      const { data, error } = await db.rpc("prospect_inbound", { p_channel: "whatsapp", p_address: m.from, p_external_id: m.id, p_body: body, p_name: value.contacts?.find((c) => c.wa_id === m.from)?.profile?.name ?? "" });
      if (error) return new Response("tente de novo", { status: 500 });
      if (data) touched.add(data);
    }
  }
  if (touched.size) after(() => answer([...touched]));
  return new Response("ok");
}

async function answer(messages: string[]) {
  const { data } = await createAdminClient().from("prospect_messages").select("prospect_id").in("id", messages);
  for (const id of new Set((data ?? []).map((m) => m.prospect_id))) await handleProspect(id).catch((e) => console.error("[prospecção] resposta", (e as { code?: string }).code ?? "erro"));
}
