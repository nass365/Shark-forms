import type { ClientStatus, MemberRole } from "@/types/database";

export const ROLE_LABELS: Record<MemberRole, string> = {
  owner: "Dono",
  admin: "Administrador",
  traffic_manager: "Gestor de tráfego",
  sdr: "SDR / Atendimento",
  client_viewer: "Cliente (só leitura)",
};

export const ROLE_HINTS: Record<MemberRole, string> = {
  owner: "Acesso total, inclusive à equipe da agência",
  admin: "Acesso total a todos os clientes",
  traffic_manager: "Vê campanhas, leads e relatórios do cliente escolhido",
  sdr: "Atende e edita leads do cliente escolhido",
  client_viewer: "Vê campanhas, leads e relatórios, sem editar",
};

export const CLIENT_STATUS_LABELS: Record<ClientStatus, string> = { active: "Ativo", paused: "Pausado", archived: "Arquivado" };
