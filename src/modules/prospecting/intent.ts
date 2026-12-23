import { plain } from "./model";

export type Intent = "opt_out" | "legal" | "wants_human" | "data_source" | "who" | "not_interested" | "has_agency" | "price" | "no_time" | "bad_experience" | "think" | "slot" | "schedule" | "interested" | "how" | "greeting" | "answer" | "media" | "unknown";

/** Ordem importa: na dúvida entre parar e continuar, para. */
const RULES: [Intent, RegExp][] = [
  ["opt_out", /^\W*(sair|pare|parar|parem|stop|cancelar|remover|descadastrar|unsubscribe)\W*$|nao (quero|desejo|autorizo|aceito)( mais)? (receber|contato|mensage|ser contat|que (me )?(mandem|liguem|entrem))|nao (me |nos )?(mande|mandem|envie|enviem|chame|chamem|ligue|liguem|perturbe|contate|contatem|incomode)|par(e|em|ar) de (me |nos )?(mandar|enviar|ligar|chamar|contatar|incomodar)|(remov|retir|tir|exclu|apag|delet)\w* .{0,25}(meu|minha|nosso|nossa|meus|dados|numero|contato|lista|cadastro)|descadastr|\bspam\b|me (esquece|deixa em paz)/],
  ["legal", /\blgpd\b|advogad|\bprocon\b|\bprocess(o judicial|ar voces|ar a empresa)|denunci|medida judicial|reclamacao/],
  ["wants_human", /(falar|conversar) com (uma |um |alguma |algum )?(pessoa|humano|atendente|responsavel|alguem)|(voce|isso|e) (e )?(um |uma )?(robo|bot|ia)\b|me liga|pode(m)? (me )?ligar/],
  ["data_source", /(como|onde|aonde) (voces |voce |vc |vcs )?(conseguiu|conseguiram|pegou|pegaram|achou|acharam|encontrou|encontraram|tem|tiveram|obteve)|quem (te )?(passou|deu) (o |meu|esse)/],
  ["not_interested", /(nao|sem) (tenho|temos|ha|tem)? ?interesse|nao (me |nos )?interessa|^nao,? obrigad|nao (preciso|precisamos|queremos|quero)\b|agora nao,? obrigad|^\W*nao\W*$/],
  ["has_agency", /\b(ja|temos|tenho)\b.{0,30}(agencia|gestor|quem (faz|cuida)|social media|marketing (interno|proprio))/],
  ["bad_experience", /(ja (tentei|tentamos|fiz|fizemos|investi)|nao (funcionou|deu certo|deu resultado)|dinheiro (fora|perdido)|experiencia ruim)/],
  ["price", /\b(preco|valor(es)?|quanto (custa|fica|e|cobra|sai)|custo|orcamento|mensalidade|caro)\b/],
  ["slot", /^\W*(opcao |numero |a |o )?[1-3]\W*$/],
  ["no_time", /(sem tempo|muito corrid|correria|ocupad[oa]|agora nao (posso|da|consigo)|mais tarde|outro (momento|dia)|semana que vem|mes que vem|depois (eu )?(falo|vejo|te)|(falo|vejo|respondo|retorno|conversamos) depois)/],
  ["think", /(vou|preciso|deixa eu|vamos) (pensar|ver|analisar|avaliar|conversar com)/],
  ["schedule", /\b(agendar|agenda|marcar|reuniao|horario|disponibilidade|call|videochamada)\b/],
  ["who", /quem (e|sao|esta) (voce|voces|falando|ai)|quem fala|do que se trata|qual (a )?empresa/],
  ["how", /como (funciona|e feito|seria|trabalham)|(me )?(explica|conta|fala) (mais|melhor|como)|mais (informac|detalhe)|o que (voces|vcs|exatamente)/],
  ["interested", /\b(sim|claro|quero|queremos|pode (mandar|ser|falar)|tenho interesse|temos interesse|me interessa|interessante|gostei|bora|vamos|com certeza|ok|beleza|perfeito|legal)\b|👍/],
  ["greeting", /^\W*(oi|ola|bom dia|boa tarde|boa noite|opa|e ai|tudo bem)\b/],
];

/** Tira a mensagem citada nas respostas de e-mail, para não interpretar o nosso próprio texto. */
export const ownText = (body: string) => body.split(/^\s*(?:>|-{3,}|_{5,}|Em .{5,120}escreveu:|On .{5,120}wrote:|De: |From: )/m)[0].trim();

export function readIntent(raw: string, pending: string | null): Intent {
  const text = plain(ownText(raw)).replace(/\s+/g, " ").trim();
  if (!text) return "media";
  if (text.length > 600) return RULES.slice(0, 2).find(([, re]) => re.test(text))?.[0] ?? "unknown";
  // "não" responde à pergunta em aberto, sem significar desinteresse.
  const asked = pending === "ads" || pending === "decision";
  const found = RULES.find(([, re]) => re.test(text))?.[0];
  if (asked) {
    if (/^\W*(sim|nao|ainda nao|ja|as vezes)\b/.test(text) && text.length < 60 && !["opt_out", "legal", "wants_human"].includes(found ?? "") && !/interesse|obrigad/.test(text)) return "answer";
    if (!found || ["has_agency", "interested", "bad_experience", "greeting"].includes(found)) return "answer";
  }
  return found ?? "unknown";
}
