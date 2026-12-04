import type { CSSProperties } from "react";
import type { DesignSettings } from "@/lib/form-schema/schema";

/** Converte as configurações de design em variáveis CSS usadas pelo renderizador. */
export function themeStyle(design: DesignSettings): CSSProperties {
  return {
    "--fr-bg": design.backgroundColor,
    "--fr-question": design.questionColor,
    "--fr-answer": design.answerColor,
    "--fr-button": design.buttonColor,
    "--fr-button-text": design.buttonTextColor,
    "--fr-radius": `${design.radius}px`,
    "--fr-border": `${design.borderWidth}px`,
    backgroundColor: design.backgroundColor,
    color: design.questionColor,
  } as CSSProperties;
}

export const LOGO_HEIGHT: Record<DesignSettings["logoSize"], string> = { sm: "h-6", md: "h-9", lg: "h-14" };

/** Classes do botão principal conforme o estilo escolhido. */
export function buttonClass(style: DesignSettings["buttonStyle"]): string {
  const base =
    "inline-flex items-center justify-center gap-2 rounded-[var(--fr-radius)] px-5 h-11 text-base font-semibold transition-all active:translate-y-px disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--fr-button)]";
  switch (style) {
    case "outline":
      return `${base} border-[length:var(--fr-border)] border-[var(--fr-button)] text-[var(--fr-button)] hover:bg-[color-mix(in_oklab,var(--fr-button)_10%,transparent)]`;
    case "soft":
      return `${base} bg-[color-mix(in_oklab,var(--fr-button)_15%,transparent)] text-[var(--fr-button)] hover:bg-[color-mix(in_oklab,var(--fr-button)_22%,transparent)]`;
    default:
      return `${base} bg-[var(--fr-button)] text-[var(--fr-button-text)] shadow-sm hover:brightness-110`;
  }
}

/** Contêiner de alternativa (choice), com estado selecionado. */
export const CHOICE_CLASS =
  "group flex w-full items-center gap-3 rounded-[var(--fr-radius)] border-[length:var(--fr-border)] border-[color-mix(in_oklab,var(--fr-answer)_45%,transparent)] bg-[color-mix(in_oklab,var(--fr-answer)_7%,transparent)] px-3 py-2.5 text-left text-[var(--fr-answer)] transition-colors hover:bg-[color-mix(in_oklab,var(--fr-answer)_16%,transparent)] data-[selected=true]:border-[var(--fr-answer)] data-[selected=true]:bg-[color-mix(in_oklab,var(--fr-answer)_22%,transparent)] focus-visible:outline-2 focus-visible:outline-[var(--fr-answer)]";

export const KEY_BADGE_CLASS =
  "flex size-6 shrink-0 items-center justify-center rounded-[calc(var(--fr-radius)*0.5)] border-[length:var(--fr-border)] border-[color-mix(in_oklab,var(--fr-answer)_50%,transparent)] text-xs font-semibold group-data-[selected=true]:bg-[var(--fr-answer)] group-data-[selected=true]:text-[var(--fr-bg)]";

export function inputClass(style: DesignSettings["inputStyle"]): string {
  const base =
    "w-full bg-transparent text-xl sm:text-2xl text-[var(--fr-answer)] placeholder:text-[color-mix(in_oklab,var(--fr-answer)_40%,transparent)] outline-none transition-colors";
  return style === "box"
    ? `${base} rounded-[var(--fr-radius)] border-[length:var(--fr-border)] border-[color-mix(in_oklab,var(--fr-answer)_40%,transparent)] px-4 py-3 focus:border-[var(--fr-answer)] bg-[color-mix(in_oklab,var(--fr-answer)_5%,transparent)]`
    : `${base} border-b-[length:var(--fr-border)] border-[color-mix(in_oklab,var(--fr-answer)_40%,transparent)] pb-2 focus:border-[var(--fr-answer)]`;
}
