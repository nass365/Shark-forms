import "server-only";
import { appSecretProof, requestJson, type Credentials } from "@/modules/ads/graph";
import type { Change } from "./model";

/**
 * A ÚNICA escrita em anúncios de todo o sistema. Só aceita pausar, reativar ou
 * trocar o orçamento diário. Não cria nem exclui nada. Não repete sozinha:
 * uma resposta perdida é conferida pela leitura, nunca reenviada.
 * Chame apenas por execute.ts, depois da liberação do banco.
 */
export async function writeChange({ graphUrl, appSecret, token }: Credentials, objectId: string, change: Change): Promise<void> {
  if (!/^\d{1,32}$/.test(objectId)) throw new Error("ID inválido");
  const field: Record<string, string> = "status" in change ? { status: change.status } : { daily_budget: String(change.daily_budget) };
  if ("daily_budget" in change && !(Number.isSafeInteger(change.daily_budget) && change.daily_budget > 0)) throw new Error("orçamento inválido");
  await requestJson(`${graphUrl}/${objectId}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: new URLSearchParams({ ...field, appsecret_proof: appSecretProof(token, appSecret) }),
  });
}
