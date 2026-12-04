"use client";

import { createContext, useContext, useId, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, ExternalLink, Info, Server, ShieldCheck } from "lucide-react";
import { BLOCK_TYPE_LABELS } from "@/lib/form-schema/schema";
import { PIXEL_ID_PATTERN, isContactCandidate, isPixelActive, type TrackingConfig } from "@/lib/tracking/settings";
import type { CapiAvailability } from "@/lib/tracking/capi";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { useEditor, useEditorStore } from "./context";
import { Row, Section, SwitchRow, useSyncedState } from "./fields";

/** Quais tokens da Conversions API existem no servidor (nunca os tokens). */
const CapiContext = createContext<CapiAvailability>({ defaultToken: false, pixelIds: [] });

export function CapiProvider({ value, children }: { value: CapiAvailability; children: ReactNode }) {
  return <CapiContext value={value}>{children}</CapiContext>;
}

const EVENT_ROWS: { key: keyof TrackingConfig["events"]; name: string; description: string }[] = [
  { key: "pageView", name: "PageView", description: "Acesso à página pública do formulário." },
  { key: "viewContent", name: "ViewContent", description: "O formulário foi exibido ao visitante (uma vez por sessão)." },
  { key: "lead", name: "Lead", description: "Formulário concluído e enviado. Nunca dispara só por iniciar." },
  { key: "contact", name: "Contact", description: "Pedido de contato: ao concluir, se uma das perguntas abaixo foi respondida." },
];

function StatusPill({ tone, children }: { tone: "ok" | "warn" | "off"; children: ReactNode }) {
  const styles = {
    ok: "bg-success/15 text-success",
    warn: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
    off: "bg-muted text-muted-foreground",
  }[tone];
  return <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${styles}`}>{children}</span>;
}

export function TrackingPanel() {
  const store = useEditorStore();
  const tracking = useEditor((s) => s.doc.tracking);
  const blocks = useEditor((s) => s.doc.schema.blocks);
  const capi = useContext(CapiContext);
  const pixelInputId = useId();
  const [pixelText, setPixelText] = useSyncedState(tracking.pixelId ?? "");
  const set = (patch: Partial<TrackingConfig>, key?: string) => store.getState().updateTracking(patch, key);

  const pixelTextValid = pixelText === "" || PIXEL_ID_PATTERN.test(pixelText);
  const active = isPixelActive(tracking.pixelId, tracking);
  const capiReady = !!tracking.pixelId && (capi.defaultToken || capi.pixelIds.includes(tracking.pixelId));
  const candidates = blocks.filter(isContactCandidate);

  return (
    <div>
      <Section
        title="Meta Pixel"
        action={
          active ? (
            <StatusPill tone="ok">
              <span className="size-1.5 rounded-full bg-success" /> Ativo
            </StatusPill>
          ) : tracking.enabled && !tracking.pixelId ? (
            <StatusPill tone="warn">Falta o ID</StatusPill>
          ) : (
            <StatusPill tone="off">Desativado</StatusPill>
          )
        }
      >
        <Row label="ID do Pixel" htmlFor={pixelInputId} hint="Gerenciador de Eventos → Fontes de dados → seu Pixel → ID (apenas números).">
          <Input
            id={pixelInputId}
            inputMode="numeric"
            autoComplete="off"
            placeholder="Ex.: 123456789012345"
            value={pixelText}
            aria-invalid={!pixelTextValid}
            maxLength={20}
            onChange={(e) => {
              const next = e.target.value.replace(/\D/g, "");
              setPixelText(next);
              if (next === "") set({ pixelId: null }, "pixel");
              else if (PIXEL_ID_PATTERN.test(next)) set({ pixelId: next }, "pixel");
            }}
            className="font-mono"
          />
          {!pixelTextValid ? <p className="text-[11px] text-destructive">O ID do Pixel tem de 5 a 20 dígitos.</p> : null}
        </Row>

        <SwitchRow
          label="Ativar rastreamento"
          hint={tracking.pixelId ? undefined : "Informe o ID do Pixel para ativar."}
          checked={tracking.enabled}
          onChange={(v) => set({ enabled: v })}
        />

        {tracking.pixelId ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs">
            <span className="min-w-0">
              <span className="block text-muted-foreground">Pixel associado</span>
              <span className="block truncate font-mono font-medium">{tracking.pixelId}</span>
            </span>
            <a
              href={`https://business.facebook.com/events_manager2/list/pixel/${tracking.pixelId}/overview`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex shrink-0 items-center gap-1 font-medium text-primary hover:underline"
            >
              Gerenciador <ExternalLink className="size-3" />
            </a>
          </div>
        ) : null}
      </Section>

      <Section title="Eventos">
        <div className="space-y-3">
          {EVENT_ROWS.map((row) => (
            <SwitchRow
              key={row.key}
              label={row.name}
              hint={row.description}
              checked={tracking.events[row.key]}
              onChange={(v) => set({ events: { ...tracking.events, [row.key]: v } })}
            />
          ))}
        </div>

        {tracking.events.contact ? (
          <div className="space-y-2 rounded-lg border p-3">
            <p className="text-xs font-medium">Perguntas que indicam pedido de contato</p>
            {candidates.length === 0 ? (
              <p className="text-[11px] text-muted-foreground">Adicione uma pergunta de e-mail, telefone ou Sim/Não (ex.: “Quer que entremos em contato?”).</p>
            ) : (
              <ul className="space-y-1.5">
                {candidates.map((b) => {
                  const checked = tracking.contactBlockIds.includes(b.id);
                  const id = `contact-${b.id}`;
                  return (
                    <li key={b.id} className="flex items-start gap-2">
                      <Checkbox
                        id={id}
                        checked={checked}
                        onCheckedChange={(v) =>
                          set({
                            contactBlockIds: v ? [...tracking.contactBlockIds, b.id] : tracking.contactBlockIds.filter((x) => x !== b.id),
                          })
                        }
                        className="mt-0.5"
                      />
                      <label htmlFor={id} className="min-w-0 text-xs leading-snug">
                        <span className="block truncate">{b.title || "Pergunta sem título"}</span>
                        <span className="text-muted-foreground">
                          {BLOCK_TYPE_LABELS[b.type]}
                          {b.type === "yes_no" ? " · conta só quando a resposta é Sim" : ""}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            {tracking.contactBlockIds.length === 0 && candidates.length > 0 ? (
              <p className="flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-400">
                <AlertTriangle className="size-3" /> Marque ao menos uma pergunta, senão Contact nunca dispara.
              </p>
            ) : null}
          </div>
        ) : null}
      </Section>

      <Section title="Privacidade">
        <SwitchRow
          label="Pedir consentimento de cookies"
          hint="O Pixel só é carregado depois que o visitante aceita. Recusando, nenhum evento é enviado ao Meta."
          checked={tracking.requireConsent}
          onChange={(v) => set({ requireConsent: v })}
        />
        {!tracking.requireConsent ? (
          <p className="flex gap-1.5 rounded-md bg-amber-500/10 p-2 text-[11px] leading-snug text-amber-800 dark:text-amber-300">
            <AlertTriangle className="mt-px size-3.5 shrink-0" />
            Sem o aviso, o Pixel carrega direto. Use apenas se você já coleta o consentimento de outra forma (LGPD).
          </p>
        ) : null}
        <p className="flex gap-1.5 text-[11px] leading-snug text-muted-foreground">
          <ShieldCheck className="mt-px size-3.5 shrink-0" />
          Respostas nunca são enviadas nos eventos: apenas o nome do formulário. No Gerenciador de Eventos, deixe desligada a
          “Correspondência avançada automática” para o Pixel não ler os campos da página.
        </p>
      </Section>

      <Section title="Conversions API">
        <SwitchRow
          label="Enviar também pelo servidor"
          hint="Os mesmos eventos saem do servidor com o mesmo event_id, e o Meta remove as duplicatas. Exige consentimento quando ele estiver ativado."
          checked={tracking.conversionsApi}
          onChange={(v) => set({ conversionsApi: v })}
        />
        {tracking.conversionsApi ? (
          capiReady ? (
            <p className="flex items-center gap-1.5 text-[11px] text-success">
              <CheckCircle2 className="size-3.5" /> Token configurado no servidor para este Pixel.
            </p>
          ) : (
            <p className="flex gap-1.5 rounded-md bg-muted p-2 text-[11px] leading-snug text-muted-foreground">
              <Server className="mt-px size-3.5 shrink-0" />
              <span>
                Nenhum token no servidor. Defina <code className="font-mono">META_CAPI_ACCESS_TOKEN</code> no <code className="font-mono">.env.local</code>{" "}
                (ou na hospedagem) e reinicie. Enquanto isso, apenas o Pixel do navegador envia eventos.
              </span>
            </p>
          )
        ) : null}
      </Section>

      <p className="flex gap-1.5 px-4 py-3 text-[11px] leading-snug text-muted-foreground">
        <Info className="mt-px size-3.5 shrink-0" />
        As configurações de rastreamento valem assim que são salvas, sem precisar publicar de novo. O Pixel roda somente na página pública,
        nunca no painel nem na pré-visualização.
      </p>
    </div>
  );
}
