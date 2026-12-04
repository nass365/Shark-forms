import type { TokenCheck } from "@/lib/form-token";

/**
 * Decide o que fazer com uma gravação pública antes de tocar no banco.
 * Função pura (testável): recebe o resultado da verificação do token e os
 * sinais de spam; devolve se a gravação segue, é descartada em silêncio ou
 * recusada com um erro HTTP.
 */
export type GuardDecision =
  | { action: "accept" }
  /** Robô detectado: responde sucesso para não ensinar o robô, mas não grava. */
  | { action: "drop" }
  | { action: "reject"; status: number; error: string };

export function guardSubmission(input: {
  token: TokenCheck;
  honeypot: string | undefined;
  completing: boolean;
  minFillMs: number;
  recentCompletionsFromIp?: number;
  maxCompletionsPerIp?: number;
}): GuardDecision {
  if (input.honeypot && input.honeypot.trim() !== "") return { action: "drop" };

  if (!input.token.ok) {
    return input.token.reason === "expired"
      ? { action: "reject", status: 403, error: "Esta página ficou aberta por muito tempo. Recarregue para continuar." }
      : { action: "reject", status: 403, error: "Sessão do formulário inválida. Recarregue a página." };
  }

  if (input.completing) {
    // Rápido demais para um humano. Recusa com mensagem (em vez de descartar)
    // para que uma pessoa muito rápida possa simplesmente enviar de novo.
    if (input.token.ageMs < input.minFillMs) {
      return { action: "reject", status: 429, error: "Aguarde um instante e envie novamente." };
    }
    if (
      input.maxCompletionsPerIp !== undefined &&
      input.recentCompletionsFromIp !== undefined &&
      input.recentCompletionsFromIp >= input.maxCompletionsPerIp
    ) {
      return { action: "reject", status: 429, error: "Limite de envios atingido. Tente novamente mais tarde." };
    }
  }
  return { action: "accept" };
}
