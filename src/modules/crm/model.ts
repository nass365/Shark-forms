import type { ActivityType, AppointmentStatus, ClientKind, LeadSource, ProposalStatus } from "@/types/database";

export const SOURCE_LABELS: Record<LeadSource, string> = {
  form: "Formulário",
  prospecting: "Prospecção (SDR)",
  referral: "Indicação",
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  event: "Evento",
  manual: "Cadastro manual",
  other: "Outra",
};

export const MANUAL_ACTIVITIES = { note: "Observação", call: "Ligação", whatsapp: "WhatsApp", email: "E-mail", meeting: "Reunião" } as const;
export type ManualActivity = keyof typeof MANUAL_ACTIVITIES;

export const APPOINTMENT_LABELS: Record<AppointmentStatus, string> = {
  scheduled: "Agendado",
  done: "Realizado",
  no_show: "Não compareceu",
  canceled: "Cancelado",
};

export const PROPOSAL_LABELS: Record<ProposalStatus, string> = { draft: "Rascunho", sent: "Enviada", accepted: "Aceita", rejected: "Recusada" };

/** O mesmo motor, com as palavras de cada operação. */
export function vocabulary(kind: ClientKind) {
  return kind === "agency"
    ? { one: "oportunidade", many: "oportunidades", One: "Oportunidade", nova: "Nova oportunidade", won: "Conquistados", company: "Clínica" }
    : { one: "lead", many: "leads", One: "Lead", nova: "Novo lead", won: "Convertidos", company: "Empresa" };
}

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export const formatMoney = (cents: number) => money.format(cents / 100);

/** "1.500,50", "R$ 1500" ou "1500.5" → centavos. Devolve null se não for um valor. */
export function parseMoney(text: string): number | null {
  const clean = text.replace(/[R$\s]/g, "");
  if (!/^\d[\d.]*(,\d{1,2})?$/.test(clean)) return null;
  // Sem vírgula, um ponto seguido de 1 ou 2 dígitos no fim é decimal; os demais são milhar.
  const normal = clean.includes(",") ? clean.replace(/\./g, "").replace(",", ".") : /^\d+\.\d{1,2}$/.test(clean) ? clean : clean.replace(/\./g, "");
  const cents = Math.round(Number(normal) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

/** "+5511900000000" → "(11) 90000-0000". Outros países ficam como estão. */
export function formatPhone(phone: string): string {
  const m = /^\+55(\d{2})(\d{4,5})(\d{4})$/.exec(phone);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : phone;
}

export function isValidPhone(text: string): boolean {
  const digits = text.replace(/\D/g, "").replace(/^0+/, "");
  return text.trim().startsWith("+") ? digits.length >= 8 && digits.length <= 15 : digits.length >= 10 && digits.length <= 15;
}

/** Mesma normalização da coluna crm_leads.search. Só números: procura por telefone. */
export function searchTerm(raw: string): string {
  const text = raw.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const term = /^[\d\s()+-]+$/.test(text) ? text.replace(/\D/g, "") : text;
  return term.slice(0, 80).replace(/[\\%_]/g, (c) => `\\${c}`);
}

const text = (v: unknown) => (typeof v === "string" ? v : null);

/** Frase do histórico para as atividades geradas pelo sistema. */
export function describeActivity(type: ActivityType, body: string | null, meta: Record<string, unknown>): string {
  switch (type) {
    case "created":
      return "Cadastro criado";
    case "form_response":
      return `Respondeu ao formulário “${body ?? ""}”`;
    case "stage_change":
      return `Mudou de ${text(meta.from) ?? "?"} para ${text(meta.to) ?? "?"}${body ? `. Motivo: ${body}` : ""}`;
    case "assigned":
      return text(meta.to) ? `Responsável: ${text(meta.to)}` : "Ficou sem responsável";
    case "appointment":
      return `${APPOINTMENT_LABELS[meta.status as AppointmentStatus] ?? "Agendamento"}: ${body ?? ""}`;
    case "proposal":
      return `Proposta ${meta.status === "draft" ? "em rascunho" : (PROPOSAL_LABELS[meta.status as ProposalStatus] ?? "").toLowerCase()}: ${body ?? ""} (${formatMoney(Number(meta.amount_cents) || 0)})`;
    case "converted":
      return "Virou cliente da agência";
    default:
      return MANUAL_ACTIVITIES[type];
  }
}
