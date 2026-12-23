import type { Intent } from "./intent";
import { OBJECTIONS, type Answers } from "./model";
import { slotLabel } from "./schedule";

export type Context = {
  sender: string; offer: string; clinic: string; privacyUrl: string; bookingUrl: string;
  pending: string | null; answers: Answers; slots: number[]; offered: number[]; source: "google" | "inbound"; unknowns: number;
};
export type Patch = { status?: "human" | "opted_out" | "lost"; why?: string; answers?: Answers & { offered?: number[] }; pending?: string | null; opportunity?: boolean; objection?: string };
export type Turn = { reply: string | null; patch: Patch; book?: number };

const Q = {
  ads: "Para eu entender o momento da clínica: vocês já fazem anúncios pagos hoje?",
  decision: "E quem decide sobre o marketing da clínica: você ou outra pessoa?",
};

/** Próximo passo da qualificação: duas perguntas curtas e depois os horários. */
function next(c: Context, lead = ""): Turn {
  const join = (text: string) => (lead ? `${lead}\n\n${text}` : text);
  if (!c.answers.ads) return { reply: join(Q.ads), patch: { pending: "ads" } };
  if (!c.answers.decision) return { reply: join(Q.decision), patch: { pending: "decision" } };
  if (c.slots.length === 0) return { reply: join("Vou pedir para alguém da equipe combinar um horário com você."), patch: { status: "human", why: "Sem horários livres na agenda" } };
  return {
    reply: join(`Podemos fazer uma conversa rápida, sem compromisso. Tenho estes horários (Brasília):\n${c.slots.map((s, i) => `${i + 1}. ${slotLabel(s)}`).join("\n")}\n\nResponda com o número ou escolha outro aqui: ${c.bookingUrl}`),
    patch: { pending: "slot", answers: { offered: c.slots }, opportunity: true },
  };
}

/**
 * SDR. Respostas fixas, escolhidas pela intenção: nada é inventado, prometido ou
 * negociado. O que foge disso vai para uma pessoa.
 */
export function respond(intent: Intent, text: string, c: Context): Turn {
  const handoff = (why: string, reply: string | null = "Vou passar para uma pessoa da nossa equipe, que continua com você por aqui."): Turn => ({ reply, patch: { status: "human", why, pending: null } });
  const objection = (key: string, reply: string): Turn => {
    const turn = next(c, reply);
    return { ...turn, patch: { ...turn.patch, objection: OBJECTIONS[key] } };
  };
  switch (intent) {
    case "opt_out":
      return { reply: `Tudo certo: não vamos mais entrar em contato. Se quiser que os dados sejam apagados, é só pedir em ${c.privacyUrl}`, patch: { status: "opted_out" } };
    case "legal": return handoff("Assunto jurídico, reclamação ou LGPD");
    case "wants_human": return handoff("Pediu para falar com uma pessoa");
    case "media": return handoff("Enviou áudio, imagem ou outro arquivo");
    case "data_source":
      return { reply: `${c.source === "google" ? "Encontramos o contato no site da própria clínica, pela busca do Google" : "Você escreveu para a gente por aqui"}. Explicamos quais dados guardamos e como pedir a exclusão em ${c.privacyUrl}. Se preferir não receber mais mensagens, responda PARAR.`, patch: {} };
    case "who":
      return { reply: `Sou o assistente virtual da ${c.sender}. Trabalhamos com ${c.offer}. Posso fazer duas perguntas rápidas para ver se faz sentido para a ${c.clinic}?`, patch: {} };
    case "not_interested":
      return { reply: "Entendido, obrigado pela resposta! Não vou insistir. Se mudar de ideia, é só escrever por aqui.", patch: { status: "lost", pending: null } };
    case "has_agency":
      return objection("has_agency", "Que bom que já têm alguém cuidando disso. A conversa pode servir como uma segunda opinião, sem precisar trocar nada.");
    case "price":
      return objection("price", "O valor depende do que a clínica precisa, então uma pessoa da equipe apresenta a proposta na conversa. O investimento em anúncios é definido por vocês.");
    case "bad_experience":
      return objection("bad_experience", "Entendo, e vale contar isso na conversa: olhamos quais contatos viram agendamento, e não só a quantidade. Não prometemos resultado garantido.");
    case "no_time":
    case "think":
      return { reply: `Sem problema, no seu tempo. Quando quiser, escolha um horário aqui: ${c.bookingUrl}`, patch: { objection: OBJECTIONS[intent], pending: null } };
    case "slot": {
      const chosen = c.pending === "slot" ? c.offered[Number(/[1-3]/.exec(text)?.[0]) - 1] : undefined;
      return chosen ? { reply: `Combinado: ${slotLabel(chosen)} (horário de Brasília). Para mudar, use ${c.bookingUrl}`, patch: { pending: null }, book: chosen } : next(c);
    }
    case "answer": {
      const answers: Answers = c.pending === "ads" ? { ads: text.slice(0, 300) } : { decision: text.slice(0, 300) };
      const turn = next({ ...c, answers: { ...c.answers, ...answers } }, "Obrigado!");
      return { ...turn, patch: { ...turn.patch, answers: { ...answers, ...turn.patch.answers } } };
    }
    case "how":
      return next(c, `Cuidamos de ${c.offer}: planejamento, anúncios e acompanhamento dos contatos até o agendamento.`);
    case "greeting": return next(c, `Olá! Sou o assistente virtual da ${c.sender}.`);
    case "schedule": case "interested": return next(c, "Ótimo!");
    default:
      return c.unknowns >= 1 ? handoff("Duas mensagens que o agente não entendeu") : { reply: "Não entendi bem. Pode escrever de outra forma? Se preferir falar com uma pessoa, é só pedir.", patch: {} };
  }
}

export const firstMessage = (c: Pick<Context, "sender" | "offer" | "clinic" | "privacyUrl">) =>
  `Olá! Aqui é o assistente virtual da ${c.sender}. Conforme autorizado por telefone, estou enviando as informações sobre ${c.offer}.\n\nPosso fazer duas perguntas rápidas para ver se faz sentido para a ${c.clinic}?\n\nPara não receber mais mensagens, responda PARAR. Seus dados: ${c.privacyUrl}`;
export const followUp = (c: Pick<Context, "sender" | "clinic" | "bookingUrl">) =>
  `Olá! Passando só uma vez para saber se as informações da ${c.sender} chegaram à ${c.clinic}. Se fizer sentido, escolha um horário: ${c.bookingUrl}\n\nEste é o último lembrete. Para não receber mais mensagens, responda PARAR.`;
