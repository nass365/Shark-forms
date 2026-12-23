// Google Places, sites de clínicas, WhatsApp e Resend simulados. Só 127.0.0.1, tudo fictício.
import { createHmac } from "node:crypto";
import { createServer } from "node:http";

export const LOCAL_PROSPECTING = {
  GOOGLE_PLACES_API_KEY: "chave-google-local", WHATSAPP_ACCESS_TOKEN: "token-whatsapp-local", WHATSAPP_PHONE_NUMBER_ID: "5550001", WHATSAPP_APP_SECRET: "segredo-whatsapp-local",
  WHATSAPP_VERIFY_TOKEN: "verificacao-local", WHATSAPP_TEMPLATE_NAME: "boas_vindas", RESEND_API_KEY: "re_local", RESEND_FROM: "NASS Company <contato@nass.test>", RESEND_WEBHOOK_SECRET: "whsec_c2VncmVkby1sb2NhbC1kZS10ZXN0ZQ==",
};

const page = ({ name, phone, wa, email, services = "", extra = "", head = "", body = "" }) => `<!doctype html><html><head><title>${name} | Estética</title><meta name="viewport" content="width=device-width">${head}</head><body>
<h1>${name}</h1><p>Clínica de estética. ${services}</p>${phone ? `<a href="tel:${phone}">Ligue</a>` : ""}${wa ? `<a href="https://wa.me/55${wa}">WhatsApp</a>` : ""}${email ? `<a href="mailto:${email}">E-mail</a>` : ""}
<a href="https://www.instagram.com/${name.toLowerCase().replace(/\W/g, "")}/">Instagram</a><a href="/contato">Contato</a>${body}${extra}</body></html>`;

/** host → caminho → resposta. */
export const demoSites = () => ({
  "www.bellapele.com.br": { "/": page({ name: "Bella Pele", phone: "(11) 3333-1001", wa: "11981111001", email: "contato@bellapele.com.br", services: "Harmonização facial, botox e depilação a laser." }), "/contato": "<html><body>Fale com a doutora Ana: ana.souza@bellapele.com.br</body></html>" },
  "derma-luz.com.br": { "/": page({ name: "Derma Luz", phone: "(11) 3333-1002", wa: "11981111002", services: "Toxina botulínica, bioestimuladores e ultraformer.", head: "<script>fbq('init','1')</script>", body: "<form><input name=nome></form>" }) },
  "corpoleve.com.br": { "/": page({ name: "Corpo Leve", phone: "(21) 3333-1003", services: "Limpeza de pele e drenagem linfática.", head: "<script>fbq('init','1')</script>", body: "<form><input name=nome></form>" }) },
  "fechado.com.br": { "/robots.txt": "User-agent: *\nDisallow: /", "/": page({ name: "Fechado", phone: "(11) 3333-1004" }) },
  "cursosdeestetica.com.br": { "/": page({ name: "Escola", phone: "(11) 3333-1005", services: "Curso de estética com botox." }) },
  "filial.bellapele.net": { "/": page({ name: "Bella Pele Filial", phone: "(11) 3333-1001", wa: "11981111001", services: "Harmonização facial, botox, laser de CO2." }) },
  "semcontato.com.br": { "/": page({ name: "Sem Contato", services: "Botox." }) },
});
export const demoPlaces = () => [
  ["place-bella", "https://www.bellapele.com.br/"], ["place-derma", "https://derma-luz.com.br/"], ["place-corpo", "https://corpoleve.com.br/"], ["place-fechado", "https://fechado.com.br/"], ["place-curso", "https://cursosdeestetica.com.br/"],
  ["place-filial", "https://filial.bellapele.net/"], ["place-semcontato", "https://semcontato.com.br/"], ["place-insta", "https://www.instagram.com/clinicax"], ["place-semsite", null],
].map(([id, websiteUri]) => ({ id, ...(websiteUri ? { websiteUri } : {}), businessStatus: "OPERATIONAL", displayName: { text: "NOME DO GOOGLE" } }));

/** @param {{ places?: any[], sites?: Record<string, Record<string, any>> }} [options] */
export function createProspectingServer({ places = demoPlaces(), sites = demoSites() } = {}) {
  /** @type {{ places: any[], sites: Record<string, Record<string, any>>, searches: any[], visits: any[], sent: any[], mails: Map<string, any>, sendMode: string }} */
  const state = { places, sites, searches: [], visits: [], sent: [], mails: new Map(), sendMode: "ok" };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
    const json = (status, data) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(data)); };
    if (url.pathname === "/v1/places:searchText") {
      if (req.headers["x-goog-api-key"] !== LOCAL_PROSPECTING.GOOGLE_PLACES_API_KEY) return json(403, {});
      state.searches.push({ body, mask: req.headers["x-goog-fieldmask"] });
      const from = Number(body.pageToken ?? 0);
      const next = from + body.pageSize < state.places.length ? { nextPageToken: String(from + body.pageSize) } : {};
      return json(200, { places: state.places.slice(from, from + body.pageSize), ...next });
    }
    const site = /^\/site\/([^/]+)(\/.*)$/.exec(url.pathname);
    if (site) {
      state.visits.push({ host: site[1], path: site[2], agent: req.headers["user-agent"] });
      const found = state.sites[site[1]]?.[site[2]];
      if (found?.redirect) { res.writeHead(302, { location: found.redirect }); return res.end(); }
      res.writeHead(found ? 200 : 404, { "content-type": site[2] === "/robots.txt" && found ? "text/plain" : "text/html; charset=utf-8" });
      return res.end(found ?? "não encontrado");
    }
    const received = /^\/emails\/receiving\/([\w-]+)$/.exec(url.pathname);
    if (received) return state.mails.has(received[1]) ? json(200, state.mails.get(received[1])) : json(404, {});
    const whatsapp = url.pathname.endsWith(`/${LOCAL_PROSPECTING.WHATSAPP_PHONE_NUMBER_ID}/messages`);
    if (whatsapp || url.pathname === "/emails") {
      if (state.sendMode === "reject") return json(400, { error: { code: 131026 } });
      const id = `${whatsapp ? "wamid" : "mail"}-${state.sent.length + 1}-${Date.now()}`;
      state.sent.push({ channel: whatsapp ? "whatsapp" : "email", id, body, text: body.text?.body ?? (whatsapp ? "[modelo]" : body.text) });
      if (state.sendMode === "lose") return req.socket.destroy();
      return whatsapp ? json(200, { messages: [{ id }] }) : json(200, { id });
    }
    json(404, {});
  });
  return { server, state };
}

/** Pedido assinado como o da Meta, com uma mensagem de texto recebida. */
export function whatsappPayload({ from, text, id, type = "text", name = "Recepção" }) {
  const value = { messaging_product: "whatsapp", metadata: { phone_number_id: LOCAL_PROSPECTING.WHATSAPP_PHONE_NUMBER_ID }, contacts: [{ wa_id: from, profile: { name } }], messages: [{ id, from, type, ...(type === "text" ? { text: { body: text } } : {}) }] };
  return signWhatsapp({ object: "whatsapp_business_account", entry: [{ id: "1", changes: [{ field: "messages", value }] }] });
}
export function signWhatsapp(payload) {
  const body = JSON.stringify(payload);
  return { body, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${createHmac("sha256", LOCAL_PROSPECTING.WHATSAPP_APP_SECRET).update(body).digest("hex")}` } };
}
export function signEmail(payload, at = Math.floor(Date.now() / 1000)) {
  const body = JSON.stringify(payload);
  const key = Buffer.from(LOCAL_PROSPECTING.RESEND_WEBHOOK_SECRET.slice(6), "base64");
  return { body, headers: { "svix-id": "msg_1", "svix-timestamp": String(at), "svix-signature": `v1,${createHmac("sha256", key).update(`msg_1.${at}.${body}`).digest("base64")}` } };
}
