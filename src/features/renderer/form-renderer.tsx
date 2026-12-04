"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, Check, ChevronDown, ChevronUp, CornerDownLeft, Loader2 } from "lucide-react";
import type { Block, DesignSettings, EndingScreen, FormSchema } from "@/lib/form-schema/schema";
import { estimateProgress, getFirstStep, getNextStep } from "@/lib/form-schema/logic";
import { isEmptyValue, isMissingRequired, validateBlockAnswer } from "@/lib/form-schema/answers";
import { FONT_CLASS } from "./fonts";
import { LOGO_HEIGHT, buttonClass, themeStyle } from "./theme";
import { BlockInput, autoAdvances } from "./block-inputs";
import { resetSessionId, saveResponse, sendEvent, setFormToken } from "./live-client";

type Screen = { kind: "welcome" } | { kind: "block"; id: string } | { kind: "ending"; id: string | null };

export type FormRendererProps = {
  schema: FormSchema;
  design: DesignSettings;
  /** preview: nada é gravado; live: envia eventos, respostas e arquivos. */
  mode: "preview" | "live";
  slug?: string;
  /** Pré-visualização: começar em uma pergunta específica. */
  startAt?: string | null;
  /** fixed = tela cheia (página pública); contained = ocupa o contêiner pai. */
  layout?: "fixed" | "contained";
  /** Token anti-spam emitido pelo servidor (somente modo live). */
  token?: string;
  /** Live: o formulário foi exibido ao visitante (chamado uma vez). */
  onDisplayed?: () => void;
  /** Live: resposta concluída e aceita pelo servidor. As respostas ficam no navegador. */
  onCompleted?: (info: { responseId: string | null; answers: Record<string, unknown> }) => void;
};

const DEFAULT_ENDING: EndingScreen = { id: "__default", title: "Obrigado! Suas respostas foram enviadas." };

function initialScreen(schema: FormSchema, startAt?: string | null): Screen {
  if (startAt) {
    if (schema.welcome?.id === startAt) return { kind: "welcome" };
    if (schema.blocks.some((b) => b.id === startAt)) return { kind: "block", id: startAt };
    if (schema.endings.some((e) => e.id === startAt)) return { kind: "ending", id: startAt };
  }
  if (schema.welcome) return { kind: "welcome" };
  const first = getFirstStep(schema);
  return first.kind === "block" ? { kind: "block", id: first.blockId } : { kind: "ending", id: first.endingId };
}

export function FormRenderer({
  schema,
  design,
  mode,
  slug,
  startAt,
  layout = "fixed",
  token,
  onDisplayed,
  onCompleted,
}: FormRendererProps) {
  const [screen, setScreen] = useState<Screen>(() => initialScreen(schema, startAt));
  const [history, setHistory] = useState<string[]>([]);
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [error, setError] = useState<string | null>(null);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [submitting, setSubmitting] = useState(false);
  const startedRef = useRef(false);
  const screenRef = useRef(screen);
  const honeypotRef = useRef<HTMLInputElement>(null);
  const live = mode === "live" && !!slug;

  useEffect(() => {
    screenRef.current = screen;
  }, [screen]);

  useEffect(() => {
    if (live) setFormToken(token);
  }, [live, token]);

  const blocksById = useMemo(() => new Map(schema.blocks.map((b) => [b.id, b])), [schema.blocks]);
  const currentBlock = screen.kind === "block" ? blocksById.get(screen.id) : undefined;
  const questionNumber = (id: string) => schema.blocks.filter((b) => b.type !== "statement").findIndex((b) => b.id === id) + 1;

  // Callbacks em ref: trocar a função do pai não dispara o efeito de novo.
  const onDisplayedRef = useRef(onDisplayed);
  const onCompletedRef = useRef(onCompleted);
  useEffect(() => {
    onDisplayedRef.current = onDisplayed;
    onCompletedRef.current = onCompleted;
  }, [onDisplayed, onCompleted]);

  useEffect(() => {
    if (!live) return;
    void sendEvent(slug!, "view");
    onDisplayedRef.current?.();
  }, [live, slug]);

  const markStarted = useCallback(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    if (live) void sendEvent(slug!, "start");
  }, [live, slug]);

  const goTo = useCallback((next: Screen, dir: 1 | -1) => {
    setDirection(dir);
    setError(null);
    setScreen(next);
  }, []);

  const setAnswer = useCallback(
    (blockId: string, value: unknown) => {
      markStarted();
      setError(null);
      setAnswers((prev) => {
        const next = { ...prev };
        if (isEmptyValue(value)) delete next[blockId];
        else next[blockId] = value;
        return next;
      });
    },
    [markStarted],
  );

  /** Valida o bloco atual e decide o próximo passo pela lógica condicional. */
  const advance = useCallback(
    async (override?: unknown) => {
      // Avanço atrasado (ex.: clique duplo) de uma tela que já foi deixada: ignorar.
      if (screenRef.current !== screen) return;
      if (screen.kind === "welcome") {
        markStarted();
        const first = getFirstStep(schema);
        goTo(first.kind === "block" ? { kind: "block", id: first.blockId } : { kind: "ending", id: first.endingId }, 1);
        return;
      }
      if (screen.kind !== "block" || !currentBlock || submitting) return;

      const raw = override !== undefined ? override : answers[currentBlock.id];
      let normalized: unknown = undefined;
      if (isMissingRequired(currentBlock, raw)) {
        setError("Esta resposta é obrigatória");
        return;
      }
      if (!isEmptyValue(raw) && currentBlock.type !== "statement") {
        const result = validateBlockAnswer(currentBlock, raw);
        if ("error" in result) {
          setError(result.error);
          return;
        }
        normalized = result.value;
      }

      const nextAnswers = { ...answers };
      if (normalized === undefined) delete nextAnswers[currentBlock.id];
      else nextAnswers[currentBlock.id] = normalized;
      setAnswers(nextAnswers);

      const step = getNextStep(schema, currentBlock.id, nextAnswers);
      // Respostas de blocos que saíram do caminho não são enviadas.
      const visited = new Set([...history, currentBlock.id]);
      const pathAnswers = Object.fromEntries(Object.entries(nextAnswers).filter(([k]) => visited.has(k)));

      if (step.kind === "ending") {
        if (live) {
          setSubmitting(true);
          const result = await saveResponse(slug!, pathAnswers, "completed", honeypotRef.current?.value);
          setSubmitting(false);
          if (!result.ok) {
            const details = result.details as Record<string, string> | undefined;
            const firstBad = details ? Object.keys(details).find((k) => blocksById.has(k)) : undefined;
            if (firstBad && firstBad !== currentBlock.id) {
              setHistory((h) => h.filter((id) => id !== firstBad));
              goTo({ kind: "block", id: firstBad }, -1);
              setError(details![firstBad]);
            } else {
              setError(details?.[currentBlock.id] ?? result.error);
            }
            return;
          }
          // Concluída: uma nova visita nesta aba gera uma nova resposta.
          resetSessionId();
          onCompletedRef.current?.({ responseId: result.data.id, answers: pathAnswers });
        }
        setHistory((h) => [...h, currentBlock.id]);
        goTo({ kind: "ending", id: step.endingId }, 1);
        return;
      }

      if (live) void saveResponse(slug!, pathAnswers, "in_progress", honeypotRef.current?.value);
      setHistory((h) => [...h, currentBlock.id]);
      goTo({ kind: "block", id: step.blockId }, 1);
    },
    [screen, currentBlock, answers, schema, history, live, slug, submitting, blocksById, goTo, markStarted],
  );

  const back = useCallback(() => {
    if (screen.kind !== "block") return;
    const previous = history.at(-1);
    if (previous) {
      setHistory((h) => h.slice(0, -1));
      goTo({ kind: "block", id: previous }, -1);
    } else if (schema.welcome) {
      goTo({ kind: "welcome" }, -1);
    }
  }, [screen, history, schema.welcome, goTo]);

  // Enter avança quando o foco não está em um campo que trata a tecla.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
      const target = e.target as HTMLElement | null;
      if (target && (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.tagName === "BUTTON")) return;
      if (screen.kind === "ending") return;
      e.preventDefault();
      void advance();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [advance, screen.kind]);

  const progress =
    screen.kind === "ending" ? 1 : screen.kind === "block" ? estimateProgress(schema, history, screen.id) : 0;
  const ending =
    screen.kind === "ending" ? (schema.endings.find((e) => e.id === screen.id) ?? schema.endings[0] ?? DEFAULT_ENDING) : null;

  // Redirecionamento do encerramento (somente na página pública).
  useEffect(() => {
    if (!live || !ending?.redirectUrl || ending.buttonLabel) return;
    const timer = setTimeout(() => window.location.assign(ending.redirectUrl!), 2500);
    return () => clearTimeout(timer);
  }, [live, ending]);

  const align = design.alignment === "center" ? "items-center text-center" : "items-start text-left";
  const containerClass =
    layout === "fixed" ? "fixed inset-0 overflow-hidden" : "relative h-full w-full overflow-hidden";
  const progressBar = design.showProgressBar && screen.kind === "block" && (
    <div className={`absolute inset-x-0 z-20 h-1 bg-[color-mix(in_oklab,var(--fr-button)_15%,transparent)] ${design.progressPosition === "top" ? "top-0" : "bottom-0"}`}>
      <motion.div className="h-full bg-[var(--fr-button)]" initial={false} animate={{ width: `${Math.round(progress * 100)}%` }} transition={{ duration: 0.4 }} />
    </div>
  );

  return (
    <div className={`${containerClass} ${FONT_CLASS[design.fontFamily]}`} style={themeStyle(design)} data-form-renderer>
      {design.backgroundImageUrl ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={design.backgroundImageUrl} alt="" className="absolute inset-0 size-full object-cover" />
          <div className="absolute inset-0" style={{ backgroundColor: design.backgroundColor, opacity: design.backgroundOverlay }} />
        </>
      ) : null}

      {progressBar}

      {live ? (
        // Honeypot: invisível para pessoas e leitores de tela; robôs costumam preencher.
        <input
          ref={honeypotRef}
          type="text"
          name="website"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          className="pointer-events-none absolute -left-[9999px] size-px opacity-0"
        />
      ) : null}

      {design.logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={design.logoUrl} alt="Logotipo" className={`absolute top-5 left-5 z-20 w-auto object-contain sm:top-6 sm:left-8 ${LOGO_HEIGHT[design.logoSize]}`} />
      ) : null}

      <div className="relative z-10 flex h-full w-full overflow-y-auto">
        <AnimatePresence mode="wait" custom={direction} initial={false}>
          <motion.div
            key={screen.kind === "block" ? screen.id : screen.kind === "ending" ? `end-${screen.id}` : "welcome"}
            custom={direction}
            initial={{ opacity: 0, y: direction * 48 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: direction * -48 }}
            transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
            className={`m-auto flex w-full max-w-2xl flex-col gap-6 px-6 py-24 sm:px-10 ${align}`}
          >
            {screen.kind === "welcome" && schema.welcome ? (
              <>
                {schema.welcome.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={schema.welcome.imageUrl} alt="" className="max-h-56 rounded-[var(--fr-radius)] object-cover" />
                ) : null}
                <h1 className="text-3xl leading-tight font-semibold sm:text-4xl">{schema.welcome.title || "Boas-vindas"}</h1>
                {schema.welcome.description ? <p className="text-lg whitespace-pre-line opacity-75">{schema.welcome.description}</p> : null}
                <div className="flex items-center gap-3">
                  <button type="button" className={buttonClass(design.buttonStyle)} onClick={() => void advance()} autoFocus>
                    {schema.welcome.buttonLabel || "Começar"}
                  </button>
                  <span className="hidden text-xs opacity-60 sm:inline">
                    pressione <strong>Enter ↵</strong>
                  </span>
                </div>
              </>
            ) : null}

            {screen.kind === "block" && currentBlock ? (
              <QuestionView
                block={currentBlock}
                number={design.showQuestionNumbers && currentBlock.type !== "statement" ? questionNumber(currentBlock.id) : null}
                value={answers[currentBlock.id]}
                error={error}
                design={design}
                mode={mode}
                slug={slug}
                submitting={submitting}
                isLast={getNextStep(schema, currentBlock.id, answers).kind === "ending"}
                onChange={(v) => setAnswer(currentBlock.id, v)}
                onAdvance={(v) => void advance(v)}
              />
            ) : null}

            {ending ? (
              <>
                {ending.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={ending.imageUrl} alt="" className="max-h-56 rounded-[var(--fr-radius)] object-cover" />
                ) : null}
                <h1 className="text-3xl leading-tight font-semibold sm:text-4xl">{ending.title || "Obrigado!"}</h1>
                {ending.description ? <p className="text-lg whitespace-pre-line opacity-75">{ending.description}</p> : null}
                {ending.redirectUrl && ending.buttonLabel ? (
                  <a href={ending.redirectUrl} className={buttonClass(design.buttonStyle)} rel="noopener noreferrer">
                    {ending.buttonLabel}
                  </a>
                ) : null}
                {ending.redirectUrl && !ending.buttonLabel ? (
                  <p className="text-sm opacity-60">{live ? "Redirecionando…" : `Redireciona para ${ending.redirectUrl}`}</p>
                ) : null}
              </>
            ) : null}
          </motion.div>
        </AnimatePresence>
      </div>

      {screen.kind === "block" ? (
        <div className={`absolute right-5 z-20 flex gap-1 ${design.progressPosition === "bottom" && design.showProgressBar ? "bottom-6" : "bottom-5"}`}>
          <button
            type="button"
            aria-label="Pergunta anterior"
            onClick={back}
            disabled={history.length === 0 && !schema.welcome}
            className="flex size-9 items-center justify-center rounded-[calc(var(--fr-radius)*0.6)] bg-[var(--fr-button)] text-[var(--fr-button-text)] disabled:opacity-40"
          >
            <ChevronUp className="size-5" />
          </button>
          <button
            type="button"
            aria-label="Próxima pergunta"
            onClick={() => void advance()}
            className="flex size-9 items-center justify-center rounded-[calc(var(--fr-radius)*0.6)] bg-[var(--fr-button)] text-[var(--fr-button-text)]"
          >
            <ChevronDown className="size-5" />
          </button>
        </div>
      ) : null}
    </div>
  );
}

function QuestionView({
  block,
  number,
  value,
  error,
  design,
  mode,
  slug,
  submitting,
  isLast,
  onChange,
  onAdvance,
}: {
  block: Block;
  number: number | null;
  value: unknown;
  error: string | null;
  design: DesignSettings;
  mode: "preview" | "live";
  slug?: string;
  submitting: boolean;
  isLast: boolean;
  onChange: (value: unknown) => void;
  onAdvance: (value?: unknown) => void;
}) {
  const showButton = !autoAdvances(block) || isLast || !isEmptyValue(value);
  const label = isLast ? "Enviar" : block.type === "statement" ? block.properties.buttonLabel || "Continuar" : "OK";

  return (
    <>
      {block.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={block.imageUrl} alt="" className="max-h-64 rounded-[var(--fr-radius)] object-cover" />
      ) : null}
      <div className="space-y-2">
        <h2 className="flex gap-3 text-2xl leading-snug font-medium sm:text-3xl">
          {number ? (
            <span className="mt-1.5 flex shrink-0 items-center gap-1 text-base text-[var(--fr-answer)]">
              {number}
              <ArrowRight className="size-4" />
            </span>
          ) : null}
          <span>
            {block.title || <span className="opacity-40">Pergunta sem título</span>}
            {block.required && block.type !== "statement" ? <span className="text-[var(--fr-answer)]"> *</span> : null}
          </span>
        </h2>
        {block.description ? <p className={`text-base whitespace-pre-line opacity-70 ${number ? "sm:pl-9" : ""}`}>{block.description}</p> : null}
      </div>

      <div className={`w-full ${number ? "sm:pl-9" : ""}`}>
        <BlockInput block={block} value={value} onChange={onChange} onAdvance={onAdvance} design={design} mode={mode} slug={slug} active />
      </div>

      {error ? (
        <p
          role="alert"
          className={`w-fit rounded-[calc(var(--fr-radius)*0.6)] bg-red-500/10 px-3 py-1.5 text-sm font-medium text-red-600 ${number ? "sm:ml-9" : ""}`}
        >
          {error}
        </p>
      ) : null}
      <div className={`flex min-h-11 items-center gap-3 ${number ? "sm:pl-9" : ""}`}>
        {showButton || error ? (
          <>
            <button type="button" className={buttonClass(design.buttonStyle)} onClick={() => onAdvance()} disabled={submitting}>
              {submitting ? <Loader2 className="size-4 animate-spin" /> : null}
              {label}
              {!submitting && !isLast ? <Check className="size-4" /> : null}
            </button>
            {block.type !== "long_text" ? (
              <span className="hidden items-center gap-1 text-xs opacity-60 sm:flex">
                pressione <strong>Enter</strong> <CornerDownLeft className="size-3" />
              </span>
            ) : null}
          </>
        ) : null}
      </div>
    </>
  );
}
