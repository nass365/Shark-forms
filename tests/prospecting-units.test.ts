import { describe, expect, it } from "vitest";
import { demoSites } from "../scripts/local-supabase/prospecting.mjs";
import { readIntent } from "@/modules/prospecting/intent";
import { CITIES, searchAt } from "@/modules/prospecting/model";
import { plan, qualify } from "@/modules/prospecting/qualify";
import { bookingToken, freeSlots, offerSlots, readBookingToken, slotLabel } from "@/modules/prospecting/schedule";
import { respond, type Context } from "@/modules/prospecting/sdr";
import { brPhone, isInternalAddress, readSite, robotsAllows } from "@/modules/prospecting/site";

const site = (host: string) => readSite([{ url: new URL(`https://${host}/`), html: (demoSites() as Record<string, Record<string, string>>)[host]["/"] }]);

describe("Researcher", () => {
  it("lê só o que a clínica publica e ignora e-mail pessoal", () => {
    const html = "<html><head><title>Bella Pele | Estética</title></head><body>Clínica de estética (11) 3333-1001 ana.souza@bellapele.com.br contato@bellapele.com.br</body></html>";
    expect(readSite([{ url: new URL("https://bellapele.com.br/"), html }])).toMatchObject({ name: "Bella Pele", phone: "+551133331001", email: "contato@bellapele.com.br", relevant: true });
  });
  it("telefone brasileiro com DDD; o resto é recusado", () => {
    expect([brPhone("(11) 98765-4321"), brPhone("+55 21 3333-4444"), brPhone("0800 123 4567"), brPhone("3333-4444"), brPhone("12345678901234")]).toEqual(["+5511987654321", "+552133334444", null, null, null]);
  });
  it("respeita robots.txt: nome próprio, curinga e regra mais específica", () => {
    expect(robotsAllows("User-agent: *\nDisallow: /", "/")).toBe(false);
    expect(robotsAllows("User-agent: *\nDisallow:", "/")).toBe(true);
    expect(robotsAllows("User-agent: *\nAllow: /\n\nUser-agent: ClinicProspector\nDisallow: /", "/contato")).toBe(false);
    expect(robotsAllows("User-agent: *\nDisallow: /admin\nAllow: /admin/publico", "/admin/publico")).toBe(true);
    expect(robotsAllows("User-agent: a\nUser-agent: *\nDisallow: /*.php$", "/x.php")).toBe(false);
    expect(robotsAllows("", "/")).toBe(true);
  });
  it("nunca acessa endereço interno", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.0.1", "172.20.0.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "::ffff:a00:1", "0.0.0.0", "100.64.0.1"]) expect(isInternalAddress(ip), ip).toBe(true);
    for (const ip of ["8.8.8.8", "200.147.3.157", "2606:4700::1111"]) expect(isInternalAddress(ip), ip).toBe(false);
  });
  it("percorre cidades e termos, e filtra por estado", () => {
    expect(searchAt(0, [])).toEqual({ city: "São Paulo", uf: "SP", term: "clínica de estética" });
    expect(searchAt(CITIES.length, []).term).toBe("clínica de harmonização facial");
    expect(searchAt(0, ["SC"]).uf).toBe("SC");
    expect(new Set(CITIES.map((c) => c.join())).size).toBe(CITIES.length);
    expect(CITIES.every(([c, uf]) => c.length > 2 && /^[A-Z]{2}$/.test(uf))).toBe(true);
  });
});

describe("Qualifier e Strategist", () => {
  it("nota explicada; escola, sem telefone e fora do tema são descartados", () => {
    const good = qualify(site("www.bellapele.com.br"), 50);
    expect(good.ok).toBe(true);
    expect(good.reasons.reduce((s, r) => s + r.points, 0)).toBe(good.score);
    expect(qualify(site("corpoleve.com.br"), 50).ok).toBe(false);
    expect(qualify(site("cursosdeestetica.com.br"), 50).why).toContain("Fora do público");
    expect(qualify(site("semcontato.com.br"), 50).why).toContain("Sem telefone");
  });
  it("o roteiro só usa o que foi visto e não promete resultado", () => {
    const text = JSON.stringify(plan(site("derma-luz.com.br"), { sender_name: "NASS", offer: "tráfego pago" }, "https://x/privacidade"));
    expect(text).toContain("O site tem o Pixel da Meta");
    expect(text).not.toMatch(/garant|você não anuncia|dobrar|faturamento/i);
  });
});

describe("interpretação", () => {
  it.each([
    ["PARAR", "opt_out"], ["não quero mais receber mensagens", "opt_out"], ["Me tira dessa lista por favor", "opt_out"], ["parem de mandar mensagem", "opt_out"], ["Não me ligue mais", "opt_out"], ["quero que apague meus dados", "opt_out"], ["isso é spam", "opt_out"],
    ["Vou acionar meu advogado", "legal"], ["quero falar com uma pessoa", "wants_human"], ["você é um robô?", "wants_human"], ["Como conseguiram meu número?", "data_source"], ["Não temos interesse, obrigada", "not_interested"], ["Não, obrigado", "not_interested"],
    ["já temos agência", "has_agency"], ["Quanto custa?", "price"], ["2", "slot"], ["opção 1", "slot"], ["tô na correria", "no_time"], ["vou pensar", "think"], ["podemos marcar uma reunião", "schedule"], ["como funciona?", "how"], ["Tenho interesse sim", "interested"], ["Boa tarde", "greeting"], ["asdf qwer", "unknown"],
    ["parece interessante", "interested"], ["vou sair agora, falo depois", "no_time"], ["quem está falando?", "who"],
  ])("%s → %s", (text, intent) => expect(readIntent(text, null)).toBe(intent));
  it("pergunta em aberto: 'não' é resposta, mas 'pare' continua sendo pare", () => {
    expect([readIntent("não", "ads"), readIntent("Ainda não", "ads"), readIntent("Sou eu mesma, a dona", "decision"), readIntent("sim, temos uma agência", "ads")]).toEqual(["answer", "answer", "answer", "answer"]);
    expect([readIntent("pare", "ads"), readIntent("não quero mais receber", "ads"), readIntent("não, obrigada", "ads"), readIntent("não temos interesse", "ads")]).toEqual(["opt_out", "opt_out", "not_interested", "not_interested"]);
  });
  it("não lê a mensagem citada no e-mail", () => {
    expect(readIntent("Tenho interesse\n\nEm qua., 23 de dez. de 2026, NASS <contato@nass.test> escreveu:\n> responda PARAR", null)).toBe("interested");
  });
});

describe("SDR", () => {
  const c: Context = { sender: "NASS", offer: "tráfego", clinic: "Bella", privacyUrl: "P", bookingUrl: "B", pending: null, answers: {}, slots: [1e12, 2e12], offered: [], source: "google", unknowns: 0 };
  it("duas perguntas e depois os horários", () => {
    expect(respond("interested", "sim", c).patch.pending).toBe("ads");
    expect(respond("answer", "não", { ...c, pending: "ads" }).patch).toMatchObject({ pending: "decision", answers: { ads: "não" } });
    expect(respond("answer", "eu", { ...c, pending: "decision", answers: { ads: "não" } }).patch).toMatchObject({ pending: "slot", opportunity: true, answers: { decision: "eu", offered: [1e12, 2e12] } });
    expect(respond("slot", "2", { ...c, pending: "slot", offered: [5, 6, 7] }).book).toBe(6);
    expect(respond("slot", "2", c).book).toBeUndefined();
  });
  it("casos complexos vão para uma pessoa; preço nunca é inventado", () => {
    for (const intent of ["legal", "wants_human", "media"] as const) expect(respond(intent, "", c).patch.status).toBe("human");
    expect(respond("unknown", "", c).patch.status).toBeUndefined();
    expect(respond("unknown", "", { ...c, unknowns: 1 }).patch.status).toBe("human");
    expect(respond("price", "", c).reply).not.toMatch(/R\$|\d/);
  });
});

describe("Scheduler", () => {
  const hours = { meeting_minutes: 30, meeting_from: 9, meeting_to: 18 };
  const friday = Date.parse("2026-12-18T15:10:00-03:00");
  it("dias úteis, 2 horas de antecedência e sem conflito", () => {
    const slots = freeSlots(hours, [{ starts_at: "2026-12-21T09:15:00-03:00", minutes: 30 }], friday);
    expect(new Date(slots[0]).toISOString()).toBe("2026-12-18T20:30:00.000Z");
    expect(slots[1]).toBe(Date.parse("2026-12-21T10:00:00-03:00"));
    expect(offerSlots(slots)).toHaveLength(3);
    expect(slotLabel(slots[1])).toContain("segunda-feira");
  });
  it("o link não pode ser adivinhado", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    expect(readBookingToken(bookingToken(id, "s"), "s")).toBe(id);
    expect([readBookingToken(bookingToken(id, "s"), "outro"), readBookingToken(`${id}.`, "s"), readBookingToken(id, "s"), readBookingToken("x.y", "s")]).toEqual([null, null, null, null]);
  });
});
