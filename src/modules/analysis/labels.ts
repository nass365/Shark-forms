import type { Confidence, Verdict } from "./engine";

export const VERDICTS: Record<Verdict, { label: string; variant: "default" | "outline" | "destructive" | "secondary" }> = {
  better: { label: "Melhor que as outras", variant: "default" },
  ok: { label: "Sem problema claro", variant: "outline" },
  attention: { label: "Atenção", variant: "secondary" },
  worse: { label: "Pior que as outras", variant: "destructive" },
  inconclusive: { label: "Inconclusivo", variant: "outline" },
};
export const CONFIDENCE_LABELS: Record<Confidence["level"], string> = { high: "Confiança alta", medium: "Confiança média", low: "Confiança baixa" };

/** Preenchidos pela própria Meta em cada clique. */
export const URL_PARAMETERS = "utm_source=meta&utm_medium=paid&utm_campaign={{campaign.name}}&utm_id={{campaign.id}}&utm_content={{ad.name}}";
