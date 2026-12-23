import type { MetaErrorKind } from "./graph";

export const META_ERROR_TEXT: Record<MetaErrorKind, string> = {
  expired: "A autorização da Meta venceu ou foi retirada. A agência precisa conectar de novo em Integrações.",
  permission: "A Meta não permite mais ler esta conta. Confira o acesso no Gerenciador de Negócios.",
  rate_limit: "A Meta limitou as consultas por enquanto. Tente de novo em alguns minutos.",
  unavailable: "A Meta não respondeu. Tente de novo em instantes.",
  invalid: "Não encontramos este item nesta conta de anúncios.",
};

/** Resultado do login, lido da URL em /integrations. Só códigos conhecidos viram texto. */
export const CONNECT_ERRORS: Record<string, string> = {
  denied: "A autorização foi cancelada na Meta. Nada foi conectado.",
  state: "O login expirou ou foi aberto em outro navegador. Tente conectar de novo.",
  missing_permission: "Faltou aceitar a permissão de leitura de anúncios (ads_read). Tente de novo e mantenha-a marcada.",
  write_permission: "O app recebeu permissão para editar anúncios (ads_management). Por segurança, uma conexão de leitura não aceita isso. Remova o app nas integrações da sua conta do Facebook e conecte de novo, ou escolha conectar com permissão de edição.",
  missing_write: "Faltou aceitar a permissão de gerenciar anúncios (ads_management). A conexão anterior foi mantida.",
  no_accounts: "Esta conta da Meta não tem acesso a nenhuma conta de anúncios.",
  failed: "Não foi possível concluir a conexão com a Meta. Tente de novo em instantes.",
};
