import { SCHEMA_VERSION, type DesignSettings, type FormSchema } from "@/lib/form-schema/schema";

/**
 * Modelos do sistema. São conteúdo do produto (pontos de partida reais), não
 * dados fictícios: ao usar um modelo, uma cópia é gravada como novo formulário
 * no Supabase e passa a ser editável.
 */
export type FormTemplate = {
  id: string;
  name: string;
  category: "Marketing" | "Pesquisa" | "Eventos" | "Atendimento" | "Projetos";
  description: string;
  schema: FormSchema;
  design: Partial<DesignSettings>;
};

const choices = (...labels: string[]) => labels.map((label, i) => ({ id: `opt_${i + 1}`, label }));
const accent = (color: string): Partial<DesignSettings> => ({ buttonColor: color, answerColor: color, buttonTextColor: "#ffffff" });

export const TEMPLATES: FormTemplate[] = [
  {
    id: "lead-capture",
    name: "Captura de leads",
    category: "Marketing",
    description: "Qualifique contatos interessados com nome, e-mail, WhatsApp e momento de compra.",
    design: { buttonColor: "#ff6d00", answerColor: "#b83d00", buttonTextColor: "#111111" },
    schema: {
      schemaVersion: SCHEMA_VERSION,
      welcome: { id: "welcome", title: "Vamos conversar?", description: "Leva menos de 1 minuto.", buttonLabel: "Começar" },
      blocks: [
        { id: "name", type: "name", title: "Qual é o seu nome?", required: true, properties: { placeholder: "Seu nome" } },
        { id: "email", type: "email", title: "Qual é o seu melhor e-mail?", required: true, properties: { placeholder: "nome@email.com" } },
        { id: "phone", type: "phone", title: "E o seu WhatsApp?", required: false, properties: { placeholder: "(11) 99999-9999" } },
        {
          id: "interest",
          type: "multiple_choice",
          title: "O que você procura?",
          required: true,
          properties: { choices: choices("Conhecer a solução", "Receber uma proposta", "Tirar dúvidas"), allowOther: true },
        },
        {
          id: "timing",
          type: "multiple_choice",
          title: "Quando pretende começar?",
          required: true,
          properties: { choices: choices("Imediatamente", "Nos próximos 30 dias", "Em até 3 meses", "Só pesquisando") },
        },
      ],
      endings: [{ id: "end", title: "Obrigado! Entraremos em contato em breve." }],
      logic: [],
    },
  },
  {
    id: "nps-survey",
    name: "Pesquisa de satisfação (NPS)",
    category: "Pesquisa",
    description: "Meça a lealdade dos clientes com a escala de 0 a 10 e entenda o motivo da nota.",
    design: accent("#0f766e"),
    schema: {
      schemaVersion: SCHEMA_VERSION,
      blocks: [
        {
          id: "nps",
          type: "opinion_scale",
          title: "De 0 a 10, quanto você recomendaria nossa empresa a um amigo?",
          required: true,
          properties: { from: 0, to: 10, leftLabel: "Nada provável", rightLabel: "Muito provável" },
        },
        { id: "reason", type: "long_text", title: "Qual o principal motivo da sua nota?", required: false, properties: {} },
        {
          id: "improve",
          type: "checkboxes",
          title: "O que podemos melhorar?",
          required: false,
          properties: { choices: choices("Atendimento", "Preço", "Prazo de entrega", "Qualidade", "Comunicação") },
        },
        { id: "contact_ok", type: "yes_no", title: "Podemos entrar em contato sobre sua resposta?", required: true, properties: {} },
      ],
      endings: [{ id: "end", title: "Obrigado pelo seu tempo!" }],
      logic: [],
    },
  },
  {
    id: "event-registration",
    name: "Inscrição em evento",
    category: "Eventos",
    description: "Colete inscrições com dados do participante, sessão escolhida e restrições.",
    design: accent("#c2410c"),
    schema: {
      schemaVersion: SCHEMA_VERSION,
      welcome: { id: "welcome", title: "Garanta sua vaga", buttonLabel: "Inscrever-me" },
      blocks: [
        { id: "name", type: "short_text", title: "Nome completo", required: true, properties: {} },
        { id: "email", type: "email", title: "E-mail para envio do ingresso", required: true, properties: {} },
        { id: "company", type: "short_text", title: "Empresa ou instituição", required: false, properties: {} },
        {
          id: "session",
          type: "dropdown",
          title: "Qual sessão você vai assistir?",
          required: true,
          properties: { choices: choices("Manhã", "Tarde", "Noite") },
        },
        { id: "dietary", type: "long_text", title: "Alguma restrição alimentar ou necessidade de acessibilidade?", required: false, properties: {} },
      ],
      endings: [{ id: "end", title: "Inscrição confirmada!", description: "Você receberá os detalhes por e-mail." }],
      logic: [],
    },
  },
  {
    id: "contact",
    name: "Fale conosco",
    category: "Atendimento",
    description: "Formulário de contato simples com assunto e mensagem.",
    design: accent("#1d4ed8"),
    schema: {
      schemaVersion: SCHEMA_VERSION,
      blocks: [
        { id: "name", type: "short_text", title: "Como podemos te chamar?", required: true, properties: {} },
        { id: "email", type: "email", title: "Seu e-mail", required: true, properties: {} },
        {
          id: "subject",
          type: "multiple_choice",
          title: "Sobre o que você quer falar?",
          required: true,
          properties: { choices: choices("Dúvida", "Orçamento", "Suporte", "Parceria"), allowOther: true },
        },
        { id: "message", type: "long_text", title: "Escreva sua mensagem", required: true, properties: { maxLength: 3000 } },
      ],
      endings: [{ id: "end", title: "Mensagem recebida. Respondemos em até 1 dia útil." }],
      logic: [],
    },
  },
  {
    id: "project-brief",
    name: "Briefing de projeto",
    category: "Projetos",
    description: "Entenda escopo, orçamento e prazo antes da primeira reunião.",
    design: accent("#7c3aed"),
    schema: {
      schemaVersion: SCHEMA_VERSION,
      blocks: [
        { id: "name", type: "short_text", title: "Seu nome", required: true, properties: {} },
        { id: "email", type: "email", title: "E-mail", required: true, properties: {} },
        { id: "website", type: "url", title: "Site atual (se houver)", required: false, properties: {} },
        { id: "goal", type: "long_text", title: "Qual é o objetivo do projeto?", required: true, properties: {} },
        {
          id: "budget",
          type: "multiple_choice",
          title: "Faixa de investimento",
          required: true,
          properties: { choices: choices("Até R$ 5 mil", "R$ 5 mil a R$ 15 mil", "R$ 15 mil a R$ 50 mil", "Acima de R$ 50 mil") },
        },
        { id: "deadline", type: "date", title: "Prazo desejado", required: false, properties: {} },
        { id: "priority", type: "rating", title: "Qual a urgência do projeto?", required: false, properties: { steps: 5, shape: "star" } },
      ],
      endings: [{ id: "end", title: "Briefing recebido! Vou analisar e retorno em breve." }],
      logic: [],
    },
  },
];

export function getTemplate(id: string): FormTemplate | undefined {
  return TEMPLATES.find((t) => t.id === id);
}
