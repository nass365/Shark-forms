import type { AgentId, AgentMode, TaskStatus } from "@/types/database";

export const AGENTS: Record<AgentId, { name: string; role: string }> = {
  intake: { name: "Recepção", role: "Transforma as respostas dos formulários em leads do CRM." },
  researcher: { name: "Pesquisador", role: "Encontra e avalia clínicas pela API do Google." },
  sdr: { name: "SDR", role: "Conversa com quem autorizou e marca reuniões." },
  analyst: { name: "Analista de campanhas", role: "Cruza Meta, formulários e CRM uma vez por semana." },
  optimizer: { name: "Otimizador de campanhas", role: "Propõe mudanças todo dia. Só executa o que as regras do cliente liberam." },
  supervisor: { name: "Supervisor", role: "Grava o relatório da semana." },
};
export const AGENT_ORDER = Object.keys(AGENTS) as AgentId[];

export const MODES: Record<AgentMode, string> = { auto: "Automático", approval: "Pedir aprovação", off: "Desligado" };

export const CAPABILITIES: Record<string, string> = {
  "leads.create": "Criar leads a partir de respostas", "reports.create": "Gravar relatórios", "prospects.search": "Pesquisar clínicas",
  "messages.reply": "Responder clínicas", "messages.start": "Enviar a primeira mensagem autorizada", "meetings.book": "Marcar reuniões",
  "analysis.create": "Analisar campanhas", "campaigns.propose": "Propor mudanças em campanhas", "campaigns.change": "Executar mudanças já liberadas pelas regras do cliente",
};

export const KINDS: Record<string, string> = {
  "intake.process": "Transformar respostas em leads", "sdr.reply": "Responder clínica", "sdr.outreach": "Enviar mensagens autorizadas", "optimizer.evaluate": "Avaliar conta de anúncios",
  "optimizer.execute": "Executar mudanças liberadas", "analyst.analyze": "Analisar campanhas", "researcher.search": "Pesquisar clínicas", "supervisor.report": "Relatório da semana",
};

export const STATUS: Record<TaskStatus, { label: string; tone: "default" | "secondary" | "destructive" | "outline" }> = {
  waiting: { label: "Espera aprovação", tone: "default" }, queued: { label: "Na fila", tone: "secondary" }, running: { label: "Em execução", tone: "secondary" }, done: { label: "Concluída", tone: "outline" },
  failed: { label: "Falhou", tone: "destructive" }, blocked: { label: "Bloqueada", tone: "outline" }, rejected: { label: "Recusada", tone: "outline" }, cancelled: { label: "Cancelada", tone: "outline" }, expired: { label: "Venceu", tone: "outline" },
};

export const ORIGINS = { schedule: "Rotina", event: "Acontecimento", agent: "Outro agente" };

export type Report = {
  agents: { agent: AgentId; done: number; failed: number; blocked: number; rejected: number }[];
  clients: { id: string; name: string; leads: number; qualified: number; won: number; meetings: number; analyses: number; proposed: number; executed: number; automatic: number; undone: number }[];
  prospecting: { qualified: number; calls: number; sent: number; received: number; opted_out: number };
  people: { tasks: number; proposals: number };
};

type Alert = { kind: string; client_id: string | null; amount: number; detail: string | null };
/** Texto e destino de cada alerta. `client`: nome e endereço do cliente, quando houver. */
export function describeAlert({ kind, amount, detail }: Alert, client?: { name: string; slug: string }): { text: string; href: string } {
  const agent = detail && Object.hasOwn(AGENTS, detail) ? AGENTS[detail as AgentId].name : "Um agente";
  const at = client ? ` em ${client.name}` : "";
  const many = (one: string, other: string) => `${amount} ${amount === 1 ? one : other}`;
  switch (kind) {
    case "silent": return { text: "A rotina da central ainda não rodou, ou parou há mais de 26 horas. Confira o CRON_SECRET na hospedagem.", href: "/agents?ver=tarefas" };
    case "agent_off": return { text: `${agent} foi desligado sozinho depois de três falhas seguidas.`, href: "/agents?ver=agentes" };
    case "client_paused": return { text: `${agent} foi pausado${at} depois de três falhas seguidas.`, href: "/agents?ver=agentes" };
    case "task_failed": return { text: `${agent}: ${many("tarefa falhou", "tarefas falharam")}${at} e ainda não se resolveu.`, href: "/agents?ver=tarefas&situacao=failed" };
    case "intake_failed": return { text: `${many("resposta ainda não virou lead", "respostas ainda não viraram lead")}.`, href: "/audit" };
    case "meta_expired": return { text: `A conexão da Meta de ${detail} venceu. Conecte de novo.`, href: "/integrations" };
    case "meta_expiring": return { text: `A conexão da Meta de ${detail} vence em menos de 10 dias.`, href: "/integrations" };
    case "action_uncertain": return { text: `${many("alteração sem confirmação", "alterações sem confirmação")} da Meta${at}. Confira antes de qualquer outra.`, href: client ? `/c/${client.slug}/otimizacao` : "/clients" };
    case "message_uncertain": return { text: `${many("mensagem sem confirmação de envio", "mensagens sem confirmação de envio")} nos últimos 7 dias.`, href: "/prospecting?ver=equipe" };
    case "reply_late": return { text: `${many("clínica espera resposta", "clínicas esperam resposta")} há mais de uma hora.`, href: "/prospecting?ver=conversa" };
    default: return { text: "Há algo para conferir.", href: "/agents" };
  }
}
