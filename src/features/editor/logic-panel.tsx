"use client";

import { ArrowDown, ArrowUp, CornerDownRight, GitBranch, Plus, Trash2, X } from "lucide-react";
import type { Block, Condition, ConditionOperator, LogicRule } from "@/lib/form-schema/schema";
import { hasChoices } from "@/lib/form-schema/schema";
import { OPERATOR_LABELS, operatorNeedsValue, operatorsFor } from "@/lib/form-schema/logic";
import { createRule, newId } from "@/lib/form-schema/factory";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useEditor, useEditorShallow, useEditorStore } from "./context";
import { SimpleSelect, type SelectOption } from "./simple-select";
import { Segmented } from "./fields";

const NEW_ENDING = "__new_ending";

function questionLabel(block: Block, index: number) {
  return `${index + 1}. ${block.title.trim() || "Pergunta sem título"}`;
}

export function LogicPanel() {
  const store = useEditorStore();
  const selectedId = useEditor((s) => s.selectedId);
  const blocks = useEditor((s) => s.doc.schema.blocks);
  const endings = useEditor((s) => s.doc.schema.endings);
  const rules = useEditorShallow((s) => s.doc.schema.logic.filter((r) => r.from === s.selectedId));

  const index = blocks.findIndex((b) => b.id === selectedId);
  const block = blocks[index];

  if (!block) {
    return (
      <div className="flex flex-col items-center gap-2 px-6 py-16 text-center text-sm text-muted-foreground">
        <GitBranch className="size-6" />
        Selecione uma pergunta para criar regras de lógica.
      </div>
    );
  }

  const later = blocks.slice(index + 1);
  const conditional = rules.filter((r) => r.conditions.items.length > 0);
  const fallback = rules.find((r) => r.conditions.items.length === 0);
  const nextDefault = later[0];

  const targetOptions: SelectOption[] = [
    ...later.map((b) => ({ value: `block:${b.id}`, label: `Ir para ${questionLabel(b, blocks.indexOf(b))}` })),
    ...endings.map((e, i) => ({ value: `ending:${e.id}`, label: `Encerrar: ${e.title.trim() || `Encerramento ${i + 1}`}` })),
    ...(endings.length === 0 ? [{ value: NEW_ENDING, label: "Encerrar formulário (criar encerramento)" }] : []),
  ];

  function defaultAction(): LogicRule["action"] | null {
    if (later[1]) return { type: "jump_to_block", to: later[1].id };
    if (later[0]) return { type: "jump_to_block", to: later[0].id };
    if (endings[0]) return { type: "jump_to_ending", to: endings[0].id };
    return null;
  }

  function ensureAction(): LogicRule["action"] {
    const action = defaultAction();
    if (action) return action;
    const endingId = store.getState().addEnding();
    store.getState().select(block.id, "logic");
    return { type: "jump_to_ending", to: endingId };
  }

  function addRule() {
    const rule = createRule(block.id, block.id, ensureAction());
    const ops = operatorsFor(block.type);
    rule.conditions.items[0] = { blockId: block.id, operator: ops[0], value: defaultValueFor(block, ops[0]) };
    // Regras condicionais entram antes da regra "em todos os outros casos".
    store.getState().commit((d) => {
      const fallbackIndex = d.schema.logic.findIndex((r) => r.from === block.id && r.conditions.items.length === 0);
      if (fallbackIndex >= 0) d.schema.logic.splice(fallbackIndex, 0, rule);
      else d.schema.logic.push(rule);
    });
  }

  function addFallback() {
    store.getState().addRule({ id: newId("rule"), from: block.id, conditions: { combinator: "and", items: [] }, action: ensureAction() });
  }

  return (
    <div className="space-y-4 p-4">
      <div className="rounded-lg bg-muted/60 p-3 text-xs leading-relaxed text-muted-foreground">
        Ao sair de <strong className="text-foreground">{questionLabel(block, index)}</strong>, as regras são verificadas em ordem. A primeira que for
        verdadeira define o próximo passo.
      </div>

      {conditional.map((rule, i) => (
        <RuleCard
          key={rule.id}
          rule={rule}
          position={i}
          total={conditional.length}
          available={blocks.slice(0, index + 1)}
          targetOptions={targetOptions}
        />
      ))}

      <Button variant="outline" size="sm" className="w-full" onClick={addRule}>
        <Plus /> Adicionar regra
      </Button>

      <div className="space-y-2 rounded-xl border border-dashed p-3">
        <p className="flex items-center gap-1.5 text-xs font-semibold">
          <CornerDownRight className="size-3.5" /> Em todos os outros casos
        </p>
        {fallback ? (
          <div className="flex items-center gap-1.5">
            <ActionSelect rule={fallback} options={targetOptions} />
            <Button variant="ghost" size="icon-sm" aria-label="Remover regra padrão" onClick={() => store.getState().removeRule(fallback.id)}>
              <X />
            </Button>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {nextDefault ? `Segue para ${questionLabel(nextDefault, index + 1)}` : "Encerra o formulário"}
            </p>
            <Button variant="ghost" size="xs" onClick={addFallback}>
              Alterar
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function defaultValueFor(block: Block, op: ConditionOperator): Condition["value"] {
  if (!operatorNeedsValue(op)) return undefined;
  if (hasChoices(block)) return block.properties.choices[0]?.id;
  if (block.type === "yes_no") return true;
  if (block.type === "rating") return Math.ceil(block.properties.steps / 2);
  if (block.type === "opinion_scale") return 7;
  return undefined;
}

function RuleCard({
  rule,
  position,
  total,
  available,
  targetOptions,
}: {
  rule: LogicRule;
  position: number;
  total: number;
  available: Block[];
  targetOptions: SelectOption[];
}) {
  const store = useEditorStore();
  const update = (mutate: (r: LogicRule) => void, key?: string) => store.getState().updateRule(rule.id, mutate, key);
  const items = rule.conditions.items;

  return (
    <div className="space-y-3 rounded-xl border bg-card p-3 shadow-sm" aria-label={`Regra ${position + 1}`}>
      <div className="flex items-center justify-between">
        <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-[11px] font-bold text-primary">SE</span>
        <div className="flex items-center">
          <Button variant="ghost" size="icon-xs" aria-label="Subir prioridade" disabled={position === 0} onClick={() => store.getState().moveRule(rule.id, -1)}>
            <ArrowUp />
          </Button>
          <Button variant="ghost" size="icon-xs" aria-label="Descer prioridade" disabled={position === total - 1} onClick={() => store.getState().moveRule(rule.id, 1)}>
            <ArrowDown />
          </Button>
          <Button variant="ghost" size="icon-xs" aria-label="Excluir regra" className="hover:text-destructive" onClick={() => store.getState().removeRule(rule.id)}>
            <Trash2 />
          </Button>
        </div>
      </div>

      {items.map((condition, ci) => (
        <div key={ci} className="space-y-1.5">
          {ci > 0 ? (
            <p className="text-[11px] font-semibold text-muted-foreground uppercase">{rule.conditions.combinator === "and" ? "e" : "ou"}</p>
          ) : null}
          <ConditionEditor
            condition={condition}
            available={available}
            canRemove={items.length > 1}
            onChange={(next, key) => update((r) => void (r.conditions.items[ci] = next), key)}
            onRemove={() => update((r) => void r.conditions.items.splice(ci, 1))}
          />
        </div>
      ))}

      <div className="flex items-center justify-between gap-2">
        <Button
          variant="ghost"
          size="xs"
          onClick={() =>
            update((r) => {
              const last = r.conditions.items.at(-1);
              const b = available.find((x) => x.id === last?.blockId) ?? available.at(-1)!;
              const op = operatorsFor(b.type)[0];
              r.conditions.items.push({ blockId: b.id, operator: op, value: defaultValueFor(b, op) });
            })
          }
        >
          <Plus /> Condição
        </Button>
        {items.length > 1 ? (
          <div className="w-40">
            <Segmented
              ariaLabel="Combinar condições"
              value={rule.conditions.combinator}
              options={[{ value: "and", label: "Todas (E)" }, { value: "or", label: "Qualquer (OU)" }]}
              onChange={(v) => update((r) => void (r.conditions.combinator = v))}
            />
          </div>
        ) : null}
      </div>

      <div className="space-y-1.5 border-t pt-3">
        <span className="rounded-md bg-emerald-500/12 px-1.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">ENTÃO</span>
        <ActionSelect rule={rule} options={targetOptions} />
      </div>
    </div>
  );
}

function ActionSelect({ rule, options }: { rule: LogicRule; options: SelectOption[] }) {
  const store = useEditorStore();
  const current = `${rule.action.type === "jump_to_block" ? "block" : "ending"}:${rule.action.to}`;
  const valid = options.some((o) => o.value === current);
  return (
    <div className="space-y-1">
      <SimpleSelect
        ariaLabel="Destino da regra"
        value={valid ? current : null}
        placeholder="Escolha o destino"
        options={options}
        onChange={(value) => {
          if (value === NEW_ENDING) {
            const endingId = store.getState().addEnding();
            store.getState().select(rule.from, "logic");
            store.getState().updateRule(rule.id, (r) => void (r.action = { type: "jump_to_ending", to: endingId }));
            return;
          }
          const [kind, to] = value.split(":") as ["block" | "ending", string];
          store.getState().updateRule(rule.id, (r) => void (r.action = { type: kind === "block" ? "jump_to_block" : "jump_to_ending", to }));
        }}
      />
      {!valid ? <p className="text-[11px] text-destructive">O destino precisa ser uma pergunta posterior ou um encerramento.</p> : null}
    </div>
  );
}

function ConditionEditor({
  condition,
  available,
  canRemove,
  onChange,
  onRemove,
}: {
  condition: Condition;
  available: Block[];
  canRemove: boolean;
  onChange: (c: Condition, key?: string) => void;
  onRemove: () => void;
}) {
  const block = available.find((b) => b.id === condition.blockId) ?? available.at(-1)!;
  const operators = operatorsFor(block.type);
  const operator = operators.includes(condition.operator) ? condition.operator : operators[0];

  return (
    <div className="space-y-1.5 rounded-lg bg-muted/50 p-2">
      <div className="flex items-center gap-1">
        <SimpleSelect
          ariaLabel="Pergunta da condição"
          value={block.id}
          options={available.filter((b) => b.type !== "statement").map((b) => ({ value: b.id, label: questionLabel(b, available.indexOf(b)) }))}
          onChange={(id) => {
            const b = available.find((x) => x.id === id)!;
            const op = operatorsFor(b.type)[0];
            onChange({ blockId: id, operator: op, value: defaultValueFor(b, op) });
          }}
        />
        {canRemove ? (
          <Button variant="ghost" size="icon-xs" aria-label="Remover condição" onClick={onRemove}>
            <X />
          </Button>
        ) : null}
      </div>
      <SimpleSelect
        ariaLabel="Operador"
        value={operator}
        options={operators.map((op) => ({ value: op, label: OPERATOR_LABELS[op] }))}
        onChange={(op) => {
          const next = op as ConditionOperator;
          onChange({ ...condition, blockId: block.id, operator: next, value: operatorNeedsValue(next) ? (condition.value ?? defaultValueFor(block, next)) : undefined });
        }}
      />
      {operatorNeedsValue(operator) ? <ValueInput block={block} condition={{ ...condition, operator }} onChange={onChange} /> : null}
    </div>
  );
}

function ValueInput({ block, condition, onChange }: { block: Block; condition: Condition; onChange: (c: Condition, key?: string) => void }) {
  if (hasChoices(block)) {
    return (
      <SimpleSelect
        ariaLabel="Alternativa"
        value={typeof condition.value === "string" && block.properties.choices.some((c) => c.id === condition.value) ? condition.value : null}
        placeholder="Escolha a alternativa"
        options={block.properties.choices.map((c, i) => ({ value: c.id, label: c.label || `Opção ${i + 1}` }))}
        onChange={(v) => onChange({ ...condition, value: v })}
      />
    );
  }
  if (block.type === "yes_no") {
    return (
      <SimpleSelect
        ariaLabel="Resposta"
        value={condition.value === false || condition.value === "false" ? "false" : "true"}
        options={[{ value: "true", label: block.properties.yesLabel || "Sim" }, { value: "false", label: block.properties.noLabel || "Não" }]}
        onChange={(v) => onChange({ ...condition, value: v === "true" })}
      />
    );
  }
  const numeric = block.type === "number" || block.type === "rating" || block.type === "opinion_scale";
  return (
    <Input
      aria-label="Valor"
      className="h-7 bg-background text-sm"
      type={block.type === "date" ? "date" : "text"}
      inputMode={numeric ? "decimal" : undefined}
      placeholder={numeric ? "Número" : "Texto"}
      value={condition.value === undefined ? "" : String(condition.value)}
      onChange={(e) => {
        const raw = e.target.value;
        if (!numeric) return onChange({ ...condition, value: raw }, "value");
        if (raw.trim() === "") return onChange({ ...condition, value: undefined }, "value");
        const n = Number(raw.replace(",", "."));
        if (Number.isFinite(n)) onChange({ ...condition, value: n }, "value");
      }}
    />
  );
}
