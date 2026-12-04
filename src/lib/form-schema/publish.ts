import { hasChoices, type FormSchema } from "./schema";
import { operatorNeedsValue } from "./logic";

export type PublishIssue = { target: string; message: string };

/**
 * Regras de conteúdo para publicar (o schema estrutural aceita rascunhos
 * incompletos). Retorna a lista de problemas; vazia = pode publicar.
 */
export function getPublishIssues(schema: FormSchema): PublishIssue[] {
  const issues: PublishIssue[] = [];
  const indexOf = new Map(schema.blocks.map((b, i) => [b.id, i]));

  if (schema.blocks.length === 0) issues.push({ target: "form", message: "Adicione ao menos uma pergunta." });
  if (schema.welcome && !schema.welcome.title.trim()) {
    issues.push({ target: schema.welcome.id, message: "A tela de boas-vindas está sem título." });
  }

  schema.blocks.forEach((block, i) => {
    const label = `Pergunta ${i + 1}`;
    if (!block.title.trim()) issues.push({ target: block.id, message: `${label} está sem título.` });

    if (hasChoices(block)) {
      if (block.properties.choices.length === 0) issues.push({ target: block.id, message: `${label} não tem alternativas.` });
      if (block.properties.choices.some((c) => !c.label.trim())) {
        issues.push({ target: block.id, message: `${label} tem alternativas sem texto.` });
      }
      const labels = block.properties.choices.map((c) => c.label.trim().toLowerCase()).filter(Boolean);
      if (new Set(labels).size !== labels.length) issues.push({ target: block.id, message: `${label} tem alternativas repetidas.` });
    }
    if (block.type === "checkboxes") {
      const { minSelections, maxSelections, choices } = block.properties;
      if (minSelections !== undefined && maxSelections !== undefined && minSelections > maxSelections) {
        issues.push({ target: block.id, message: `${label}: mínimo de seleções maior que o máximo.` });
      }
      if (minSelections !== undefined && minSelections > choices.length) {
        issues.push({ target: block.id, message: `${label}: mínimo de seleções maior que o número de alternativas.` });
      }
    }
    if (block.type === "number") {
      const { min, max } = block.properties;
      if (min !== undefined && max !== undefined && min > max) issues.push({ target: block.id, message: `${label}: mínimo maior que o máximo.` });
    }
    if (block.type === "short_text" || block.type === "long_text") {
      const { minLength, maxLength } = block.properties;
      if (minLength !== undefined && maxLength !== undefined && minLength > maxLength) {
        issues.push({ target: block.id, message: `${label}: tamanho mínimo maior que o máximo.` });
      }
    }
    if (block.type === "date") {
      const { minDate, maxDate } = block.properties;
      if (minDate && maxDate && minDate > maxDate) issues.push({ target: block.id, message: `${label}: data mínima depois da máxima.` });
    }
  });

  schema.endings.forEach((ending, i) => {
    if (!ending.title.trim()) issues.push({ target: ending.id, message: `O encerramento ${i + 1} está sem título.` });
  });

  for (const rule of schema.logic) {
    const fromIndex = indexOf.get(rule.from);
    const label = fromIndex !== undefined ? `Lógica da pergunta ${fromIndex + 1}` : "Regra de lógica";
    if (rule.conditions.items.some((c) => operatorNeedsValue(c.operator) && (c.value === undefined || c.value === ""))) {
      issues.push({ target: rule.from, message: `${label}: há condição sem valor.` });
    }
    if (rule.action.type === "jump_to_block") {
      const to = indexOf.get(rule.action.to);
      if (to === undefined || fromIndex === undefined || to <= fromIndex) {
        issues.push({ target: rule.from, message: `${label}: o destino precisa ser uma pergunta posterior.` });
      }
    }
  }

  return issues;
}
