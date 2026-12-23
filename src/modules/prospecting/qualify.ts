import type { Reason, SiteData, Strategy } from "./model";

/**
 * Qualifier. Nota de 0 a 100, só com o que foi lido no site. Mede encaixe e
 * oportunidade; não afirma nada sobre faturamento nem sobre anúncios que não vimos.
 */
export function qualify(site: SiteData, minScore: number): { ok: boolean; score: number; tier: "A" | "B" | "C"; reasons: Reason[]; why: string } {
  const s = site.signals;
  const reject = (why: string) => ({ ok: false, score: 0, tier: "C" as const, reasons: [{ text: why, points: 0 }], why });
  if (site.excluded) return reject(`Fora do público: ${site.excluded}`);
  if (!site.relevant) return reject("O site não fala de estética");
  if (!site.phone) return reject("Sem telefone comercial publicado");

  const ticket = s.services.filter((x) => !["Limpeza de pele", "Massagem e drenagem"].includes(x)).length;
  const reasons: Reason[] = [
    { text: "Clínica de estética com telefone publicado", points: 20 },
    { text: ticket ? `Procedimentos de maior valor: ${s.services.slice(0, 4).join(", ")}` : "", points: Math.min(ticket * 8, 24) },
    { text: s.whatsapp ? "Atende por WhatsApp" : "", points: s.whatsapp ? 12 : 0 },
    { text: site.instagram ? "Tem Instagram ligado ao site" : "", points: site.instagram ? 8 : 0 },
    { text: s.googleAds || s.metaPixel ? "Tem etiqueta de anúncios no site: já deu algum passo em tráfego pago" : "", points: s.googleAds || s.metaPixel ? 12 : 0 },
    { text: !s.metaPixel ? "Não encontramos o Pixel da Meta: há o que melhorar na medição" : "", points: s.metaPixel ? 0 : 10 },
    { text: !s.hasForm && !s.hasBooking ? "Sem formulário ou agendamento no site" : "", points: s.hasForm || s.hasBooking ? 0 : 8 },
    { text: site.email ? "E-mail comercial publicado" : "", points: site.email ? 6 : 0 },
  ].filter((r) => r.points > 0);
  const score = Math.min(100, reasons.reduce((sum, r) => sum + r.points, 0));
  const ok = score >= minScore;
  return { ok, score, tier: score >= 75 ? "A" : score >= 60 ? "B" : "C", reasons, why: ok ? "" : `Nota ${score}, abaixo do mínimo ${minScore}` };
}

/** Strategist. Ângulo, fatos verificados e roteiro da ligação. Nunca promete resultado. */
export function plan(site: SiteData, settings: { sender_name: string; offer: string }, privacyUrl: string): Strategy {
  const s = site.signals;
  const angle = !s.metaPixel && (s.googleAds || s.analytics) ? "Medir o que já existe" : s.metaPixel || s.googleAds ? "Qualidade dos contatos que os anúncios trazem" : !s.hasForm && !s.hasBooking ? "Transformar visitas em agendamentos" : "Atrair mais pacientes para os procedimentos principais";
  const facts = [
    s.services.length ? `Oferece ${s.services.slice(0, 3).join(", ").toLowerCase()}` : "",
    s.metaPixel ? "O site tem o Pixel da Meta" : "Não encontramos o Pixel da Meta no site",
    s.hasForm || s.hasBooking ? "O site tem formulário ou agendamento" : "Não encontramos formulário nem agendamento no site",
    s.mobile ? "" : "O site não parece adaptado para celular",
  ].filter(Boolean);
  const hook = {
    "Medir o que já existe": "Vi que o site já mede visitas, mas não encontrei o Pixel da Meta, que mostra quais anúncios trazem pacientes.",
    "Qualidade dos contatos que os anúncios trazem": "Vi que o site já tem etiqueta de anúncios. Nosso trabalho é olhar quais contatos viram agendamento, e não só o custo por contato.",
    "Transformar visitas em agendamentos": "Vi o site de vocês e não encontrei um formulário ou agendamento para quem chega por lá.",
    "Atrair mais pacientes para os procedimentos principais": `Vi que vocês trabalham com ${(s.services[0] ?? "estética").toLowerCase()}.`,
  }[angle]!;
  return {
    angle, facts,
    script: `Olá, meu nome é ____, da ${settings.sender_name}. Encontrei o telefone no site da ${site.name}. Trabalhamos com ${settings.offer}.\n\n${hook}\n\nPosso falar um minuto com quem cuida do marketing?`,
    permission: `Posso mandar as informações por WhatsApp ou e-mail? Qual contato prefere, e com quem eu falo? Vocês podem pedir para parar quando quiserem. (Se perguntarem sobre os dados: ${privacyUrl})`,
  };
}
