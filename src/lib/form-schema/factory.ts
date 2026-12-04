import { nanoid } from "nanoid";
import type { Block, BlockType, Choice, EndingScreen, LogicRule, WelcomeScreen } from "./schema";

export const newId = (prefix: string) => `${prefix}_${nanoid(10)}`;

export function newChoice(label = ""): Choice {
  return { id: newId("opt"), label };
}

/** Bloco novo com valores padrão sensatos para cada tipo. */
export function createBlock(type: BlockType): Block {
  const base = { id: newId("q"), title: "", required: false, imageUrl: null };
  switch (type) {
    case "short_text":
      return { ...base, type, properties: { placeholder: "Digite sua resposta" } };
    case "long_text":
      return { ...base, type, properties: { placeholder: "Digite sua resposta" } };
    case "name":
      return { ...base, type, title: "Qual é o seu nome?", required: true, properties: { placeholder: "Nome e sobrenome" } };
    case "email":
      return { ...base, type, title: "Qual é o seu e-mail?", required: true, properties: { placeholder: "nome@exemplo.com" } };
    case "phone":
      return { ...base, type, title: "Qual é o seu telefone?", properties: { placeholder: "(11) 99999-9999" } };
    case "number":
      return { ...base, type, properties: {} };
    case "date":
      return { ...base, type, properties: {} };
    case "multiple_choice":
      return { ...base, type, properties: { choices: [newChoice("Opção 1"), newChoice("Opção 2")] } };
    case "checkboxes":
      return { ...base, type, properties: { choices: [newChoice("Opção 1"), newChoice("Opção 2")] } };
    case "dropdown":
      return { ...base, type, properties: { choices: [newChoice("Opção 1"), newChoice("Opção 2")], placeholder: "Selecione" } };
    case "rating":
      return { ...base, type, properties: { steps: 5, shape: "star" } };
    case "opinion_scale":
      return {
        ...base,
        type,
        title: "De 0 a 10, quanto você nos recomendaria?",
        properties: { from: 0, to: 10, leftLabel: "Nada provável", rightLabel: "Muito provável" },
      };
    case "yes_no":
      return { ...base, type, properties: {} };
    case "file_upload":
      return { ...base, type, properties: { accept: ["any"], maxSizeMb: 10, maxFiles: 1 } };
    case "url":
      return { ...base, type, properties: { placeholder: "https://" } };
    case "statement":
      return { ...base, type, properties: { buttonLabel: "Continuar" } };
  }
}

export function createWelcome(): WelcomeScreen {
  return { id: newId("welcome"), title: "Olá! Que bom ter você aqui.", description: "Leva poucos minutos.", buttonLabel: "Começar", imageUrl: null };
}

export function createEnding(): EndingScreen {
  return { id: newId("end"), title: "Obrigado! Suas respostas foram enviadas.", imageUrl: null, redirectUrl: null };
}

export function createRule(from: string, firstConditionBlock: string, action: LogicRule["action"]): LogicRule {
  return {
    id: newId("rule"),
    from,
    conditions: { combinator: "and", items: [{ blockId: firstConditionBlock, operator: "is_answered" }] },
    action,
  };
}

/** Cópia profunda com novos IDs (bloco e alternativas). */
export function cloneBlock(block: Block): Block {
  const copy = structuredClone(block) as Block;
  copy.id = newId("q");
  if ("choices" in copy.properties) {
    copy.properties.choices = copy.properties.choices.map((c) => ({ ...c, id: newId("opt") }));
  }
  return copy;
}
