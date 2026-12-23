import "server-only";
import { lookup as dnsLookup } from "node:dns";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { simulator, USER_AGENT_NAME, userAgent } from "./config";
import { plain, type SiteData } from "./model";

const MAX_BYTES = 1_500_000;
const TIMEOUT = 8_000;

/** Redes sociais, agregadores e páginas de terceiros: não são o site da clínica. */
const NOT_OWN = /(^|\.)(instagram|facebook|fb|linktr|wa|whatsapp|tiktok|youtube|twitter|x|linkedin|google|goo|bit|doctoralia|booksy|trinks|gendo|ifood|mercadolivre|telelistas|guiamais|beacons|bio|linkbio|taplink)\.(com|com\.br|me|ee|gl|ly|page|site|link|cc|ai|be|net)(\.br)?$/;

const internal = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) internal.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 127], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["64:ff9b::", 96], ["2002::", 16]] as const) internal.addSubnet(net, bits, "ipv6");
export const isInternalAddress = (ip: string) => {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1] ?? ip;
  return /^::ffff:/i.test(mapped) || internal.check(mapped, isIP(mapped) === 6 ? "ipv6" : "ipv4");
};

/** O endereço conferido é o mesmo usado na conexão: o DNS não pode trocar no meio. */
const publicLookup: LookupFunction = (hostname, options, callback) =>
  dnsLookup(hostname, { ...options, all: true }, (error, found) => {
    const list = found as unknown as { address: string; family: number }[];
    if (error) return callback(error, "", 0);
    if (list.length === 0 || list.some((a) => isInternalAddress(a.address))) return callback(Object.assign(new Error("endereço interno"), { code: "EBLOCKED" }), "", 0);
    if ((options as { all?: boolean }).all) return (callback as unknown as (e: null, a: typeof list) => void)(null, list);
    callback(null, list[0].address, list[0].family);
  });

function siteAddress(raw: string): URL | null {
  if (!URL.canParse(raw)) return null;
  const url = new URL(raw);
  if (!/^https?:$/.test(url.protocol) || url.username || (url.port && !["80", "443"].includes(url.port)) || isIP(url.hostname.replace(/^\[|\]$/g, "")) || !url.hostname.includes(".")) return null;
  url.hash = "";
  return url;
}

type Fetched = { status: number; url: URL; body: string; location?: string; type: string };
function getOnce(url: URL): Promise<Fetched> {
  const local = simulator();
  const target = local ? new URL(`${local}/site/${url.hostname}${url.pathname}`) : url;
  return new Promise((resolve, reject) => {
    const request = (target.protocol === "https:" ? httpsRequest : httpRequest)(target, {
      headers: { "User-Agent": userAgent(), Accept: "text/html,text/plain", "Accept-Encoding": "gzip, br, deflate", "Accept-Language": "pt-BR" },
      ...(local ? {} : { lookup: publicLookup }),
      signal: AbortSignal.timeout(TIMEOUT),
    }, (response) => {
      const encoding = response.headers["content-encoding"];
      const stream = encoding === "gzip" ? response.pipe(createGunzip()) : encoding === "br" ? response.pipe(createBrotliDecompress()) : encoding === "deflate" ? response.pipe(createInflate()) : response;
      const chunks: Buffer[] = [];
      let size = 0;
      const done = () => resolve({ status: response.statusCode ?? 0, url, body: Buffer.concat(chunks).toString(/charset=(iso-8859-1|latin1|windows-1252)/i.test(response.headers["content-type"] ?? "") ? "latin1" : "utf8"), location: response.headers.location, type: response.headers["content-type"] ?? "" });
      stream.on("data", (chunk: Buffer) => {
        size += chunk.length;
        chunks.push(chunk);
        // O começo da página basta para o que procuramos.
        if (size > MAX_BYTES) { done(); request.destroy(); }
      });
      stream.on("end", done);
      stream.on("error", reject);
      response.on("error", reject);
    });
    request.on("error", reject);
    request.end();
  });
}

/** Segue até 4 redirecionamentos, conferindo cada destino. */
async function get(start: URL): Promise<Fetched | null> {
  let url = start;
  for (let hop = 0; hop < 5; hop++) {
    const result = await getOnce(url);
    if (result.status < 300 || result.status >= 400 || !result.location) return result;
    const next = URL.canParse(result.location, url) ? siteAddress(new URL(result.location, url).href) : null;
    if (!next) return null;
    url = next;
  }
  return null;
}

/** robots.txt: grupo com o nosso nome ou "*"; vence a regra mais específica. */
export function robotsAllows(robots: string, path: string, agent = USER_AGENT_NAME): boolean {
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[] }[] = [];
  let open = false;
  for (const line of robots.split(/\r?\n/)) {
    const match = /^\s*(user-agent|allow|disallow)\s*:\s*([^#]*)/i.exec(line);
    if (!match) continue;
    const [, key, raw] = match;
    const value = raw.trim();
    if (key.toLowerCase() === "user-agent") {
      if (!open) groups.push({ agents: [], rules: [] });
      groups.at(-1)!.agents.push(value.toLowerCase());
      open = true;
    } else {
      open = false;
      if (groups.length && value) groups.at(-1)!.rules.push({ allow: key.toLowerCase() === "allow", path: value });
    }
  }
  const own = groups.filter((g) => g.agents.includes(agent.toLowerCase()));
  const rules = (own.length ? own : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules);
  const hits = rules.filter((r) => new RegExp(`^${r.path.replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*+/g, ".*").replace(/\\?\$$/, "$")}`).test(path));
  hits.sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow));
  return hits[0]?.allow ?? true;
}

const decode = (text: string) =>
  text.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(Number(n), 0x10ffff))).replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;|&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
const attr = (tag: string, name: string) => decode(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag)?.slice(2).find((v) => v !== undefined) ?? "");
const metaOf = (html: string, key: string) => {
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) if ((attr(tag, "property") || attr(tag, "name")).toLowerCase() === key) return attr(tag, "content");
  return "";
};
/** Telefone brasileiro com DDD → +55…; o resto vira null. */
export function brPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, "").replace(/^0+/, "").replace(/^55(?=\d{10,11}$)/, "");
  return /^[1-9][1-9](9\d{8}|[2-5]\d{7})$/.test(digits) ? `+55${digits}` : null;
}

const SERVICES: [string, RegExp][] = [
  ["Harmonização facial", /harmonizacao|preenchimento labial|acido hialuronico/], ["Toxina botulínica", /botox|toxina botulinica/], ["Depilação a laser", /depilacao a laser/], ["Bioestimuladores", /bioestimulador|sculptra|radiesse/],
  ["Tecnologias corporais", /criolipolise|ultrassom microfocado|ultraformer|radiofrequencia/], ["Laser e pele", /laser de co2|lavieen|peeling|microagulhamento/], ["Limpeza de pele", /limpeza de pele/], ["Massagem e drenagem", /drenagem linfatica|massagem modeladora/],
];
const ROLE = /^(contato|atendimento|comercial|clinica|recepcao|agendamento|agenda|info|falecom|sac|marketing|adm|administrativo|ola|oi)[\w.-]*@/;

/** Só o que a própria clínica publica. E-mail pessoal de funcionário é ignorado. */
export function readSite(pages: { url: URL; html: string }[]): SiteData {
  const home = pages[0];
  const html = pages.map((p) => p.html).join("\n");
  const text = plain(decode(html.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " "));
  const hrefs = [...html.matchAll(/<a\b[^>]*>/gi)].map(([tag]) => attr(tag, "href")).filter(Boolean);
  const domain = home.url.hostname.replace(/^www\./, "").toLowerCase();

  let ldName = "";
  let ldPhone = "";
  for (const [, json] of home.html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const parsed: unknown = JSON.parse(json);
      const items = [parsed].flat().flatMap((i) => ((i as { "@graph"?: unknown[] })?.["@graph"] ?? [i]) as unknown[]) as { "@type"?: unknown; name?: unknown; telephone?: unknown }[];
      const business = items.find((i) => /business|clinic|organization|salon|spa/i.test(String(i?.["@type"])));
      if (typeof business?.name === "string") ldName ||= business.name;
      if (typeof business?.telephone === "string") ldPhone ||= business.telephone;
    } catch { /* JSON-LD quebrado é comum */ }
  }
  const title = decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(home.html)?.[1] ?? "").split(/\s[|–—-]\s/).map((t) => t.trim()).filter(Boolean);
  // "Estética" ou "Início" sozinhos descrevem a página, não a clínica.
  const named = title.filter((t) => !/^(in[ií]cio|home|p[áa]gina inicial|(cl[ií]nica( de)? )?est[ée]tica( avan[çc]ada| facial| corporal| e bem[- ]estar)*)$/i.test(t));
  const titled = named.find((t) => /cl[ií]nica|est[ée]tica|dr[a.]?\s/i.test(t)) ?? named[0] ?? title[0];
  const name = (ldName || metaOf(home.html, "og:site_name") || titled || domain).replace(/\s+/g, " ").trim().slice(0, 160);

  const waLinks = hrefs.filter((h) => /wa\.me\/|api\.whatsapp\.com|whatsapp:\/\//i.test(h));
  const whatsapp = waLinks.map((h) => brPhone(/(?:wa\.me\/|phone=)\+?(\d+)/i.exec(h)?.[1] ?? "")).find(Boolean) ?? null;
  const phone = hrefs.filter((h) => /^tel:/i.test(h)).map(brPhone).find(Boolean) ?? brPhone(ldPhone) ?? [...text.matchAll(/\(?\b\d{2}\)?\s?9?\s?\d{4}[-.\s]\d{4}\b/g)].map(([p]) => brPhone(p)).find(Boolean) ?? whatsapp;
  const emails = [...hrefs.filter((h) => /^mailto:/i.test(h)).map((h) => h.slice(7).split("?")[0]), ...(text.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? [])].map((e) => e.trim().toLowerCase());
  const email = emails.find((e) => /^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/.test(e) && ROLE.test(e)) ?? null;
  const instagram = hrefs.map((h) => /instagram\.com\/([\w.]{2,30})\/?(?:\?|$)/i.exec(h)?.[1]).find((h) => h && !["p", "reel", "explore", "stories"].includes(h)) ?? null;
  const excluded = /\b(curso|formacao|escola) de estetica\b|\bestetica automotiva\b|\bpet shop\b|\bveterinari/.exec(text)?.[0] ?? null;
  const relevant = /\bestetica\b|harmonizacao facial|depilacao a laser|dermatologia estetica|medicina estetica/.test(text);

  return {
    name, domain, siteUrl: `${home.url.origin}/`, phone, email, instagram, relevant, excluded,
    signals: {
      whatsapp, hasForm: /<form\b[\s\S]*?<(input|textarea)\b/i.test(html), hasBooking: /agendamento online|agende online|agendar online|calendly\.com|booksy\.com|trinks\.com|\/f\/[a-z0-9-]+/.test(plain(html)),
      metaPixel: /connect\.facebook\.net\/[^"']*fbevents\.js|fbq\(\s*['"]init/.test(html), googleAds: /['"]AW-\d{6,}|googleadservices\.com/.test(html), analytics: /googletagmanager\.com|['"]G-[A-Z0-9]{6,}|google-analytics\.com/.test(html),
      https: home.url.protocol === "https:", mobile: metaOf(home.html, "viewport") !== "", description: metaOf(home.html, "description") !== "",
      services: SERVICES.filter(([, re]) => re.test(text)).map(([label]) => label),
    },
  };
}

export type SiteResult = { ok: true; site: SiteData } | { ok: false; why: string; status: "no_site" | "unreachable" };

/** Visita no máximo a página inicial e duas internas, se o robots.txt deixar. */
export async function visitSite(raw: string): Promise<SiteResult> {
  const start = siteAddress(raw);
  if (!start || NOT_OWN.test(start.hostname)) return { ok: false, status: "no_site", why: "O endereço no Google não é um site próprio" };
  const robotsOf = new Map<string, string | null>();
  const allowed = async (url: URL) => {
    if (!robotsOf.has(url.origin)) {
      const file = await get(new URL("/robots.txt", url));
      robotsOf.set(url.origin, !file || file.status >= 500 || file.status === 429 ? null : file.status === 200 && !/html/i.test(file.type) ? file.body : "");
    }
    const robots = robotsOf.get(url.origin)!;
    return robots !== null && robotsAllows(robots, url.pathname + url.search);
  };
  try {
    if (!(await allowed(start))) return { ok: false, status: "unreachable", why: "O site não permite leitura automática" };
    const home = await get(start);
    if (!home || home.status !== 200 || !/html/i.test(home.type)) return { ok: false, status: "unreachable", why: "O site não respondeu com uma página" };
    if (NOT_OWN.test(home.url.hostname)) return { ok: false, status: "no_site", why: "O endereço leva a uma rede social" };
    if (home.url.origin !== start.origin && !(await allowed(home.url))) return { ok: false, status: "unreachable", why: "O site não permite leitura automática" };
    const pages = [{ url: home.url, html: home.body }];
    const links = [...new Set([...home.body.matchAll(/<a\b[^>]*>/gi)].map(([tag]) => attr(tag, "href")).filter((h) => /contato|sobre|quem-somos|unidade/i.test(h) && URL.canParse(h, home.url)).map((h) => new URL(h, home.url)).filter((u) => u.origin === home.url.origin).map((u) => u.origin + u.pathname))].slice(0, 2);
    for (const link of links) {
      const url = new URL(link);
      if (!(await allowed(url))) continue;
      const page = await get(url).catch(() => null);
      if (page?.status === 200 && /html/i.test(page.type) && page.url.origin === home.url.origin) pages.push({ url: page.url, html: page.body });
    }
    return { ok: true, site: readSite(pages) };
  } catch (error) {
    return { ok: false, status: "unreachable", why: (error as { code?: string }).code === "EBLOCKED" ? "Endereço não permitido" : "O site não respondeu" };
  }
}
