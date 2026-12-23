// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AnchorHTMLAttributes } from "react";
import { createBlock } from "@/lib/form-schema/factory";
import { defaultDesignSettings, emptyFormSchema, type FormSchema } from "@/lib/form-schema/schema";
import type { EditorDoc } from "@/features/editor/store";
import { toTrackingConfig } from "@/lib/tracking/settings";

// Folga para a máquina de publicação, que é lenta: só muda quanto se espera, não o que se confere.
configure({ asyncUtilTimeout: 20_000 });

/* ------------------------------------------------------------------ mocks */

const saved: EditorDoc[] = [];
const saveFormDraft = vi.fn(async (_id: string, _expected: string, doc: EditorDoc) => {
  saved.push(structuredClone(doc));
  return { ok: true as const, data: { updatedAt: new Date().toISOString() } };
});

vi.mock("@/actions/editor", () => ({
  saveFormDraft: (...args: [string, string, EditorDoc]) => saveFormDraft(...args),
  getPublicationState: vi.fn(),
  updateFormSlug: vi.fn(),
}));
vi.mock("@/actions/forms", () => ({ publishForm: vi.fn(), unpublishForm: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ createClient: vi.fn() }));
vi.mock("next/link", () => ({
  default: ({ href, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => <a href={href} {...props} />,
}));
vi.mock("@/features/renderer/fonts", async () => {
  const { FONT_FAMILIES } = await import("@/lib/form-schema/schema");
  return {
    FONT_CLASS: Object.fromEntries(FONT_FAMILIES.map((f) => [f, ""])),
    FONT_LABELS: Object.fromEntries(FONT_FAMILIES.map((f) => [f, f])),
  };
});

// APIs de layout ausentes no jsdom.
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  // Cada cartão do canvas ocupa uma faixa vertical própria (necessário ao dnd-kit).
  const original = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const cards = Array.from(document.querySelectorAll('section[id^="card-"]'));
    const i = cards.indexOf(this);
    if (i === -1) return original.call(this);
    const top = i * 200;
    return { x: 0, y: top, top, left: 0, right: 600, bottom: top + 180, width: 600, height: 180, toJSON() {} } as DOMRect;
  };
});

const { FormEditor } = await import("@/features/editor/form-editor");

/* ---------------------------------------------------------------- helpers */

function initialSchema(): FormSchema {
  const schema = emptyFormSchema();
  const a = createBlock("short_text");
  a.title = "Qual é o seu nome?";
  const b = createBlock("email");
  b.title = "Qual é o seu e-mail?";
  schema.blocks = [a, b];
  return schema;
}

function renderEditor() {
  return render(
    <FormEditor
      initial={{
        formId: "00000000-0000-4000-8000-000000000001",
        slug: "teste",
        updatedAt: "2026-12-03T00:00:00.000Z",
        status: "draft",
        published: null,
        siteUrl: null,
        capi: { defaultToken: false, pixelIds: [] },
        doc: {
          title: "Formulário de teste",
          schema: initialSchema(),
          design: defaultDesignSettings(),
          tracking: toTrackingConfig(null, {}),
        },
      }}
    />,
  );
}

const questionTitles = () =>
  screen.getAllByRole("textbox", { name: /^Título da pergunta \d+$/ }).map((el) => (el as HTMLTextAreaElement).value);

const lastSaved = () => saved[saved.length - 1];

beforeEach(() => {
  saved.length = 0;
  saveFormDraft.mockClear();
});
afterEach(() => cleanup());

/* ------------------------------------------------------------------ tests */

describe("Editor visual (interface)", () => {
  it("cria elementos pela biblioteca (após o selecionado) e salva no Supabase", async () => {
    const user = userEvent.setup();
    renderEditor();
    expect(questionTitles()).toHaveLength(2);

    // O primeiro elemento começa selecionado: o novo entra logo depois dele.
    await user.click(screen.getByRole("button", { name: "Adicionar Texto longo" }));
    expect(screen.getByRole("region", { name: "2. Texto longo" })).toBeInTheDocument();

    // Selecionando o último, o próximo vai para o fim.
    await user.click(screen.getByRole("textbox", { name: "Título da pergunta 3" }));
    await user.click(screen.getByRole("button", { name: "Adicionar Nota de 0 a 10" }));
    expect(screen.getByRole("region", { name: /^4\. Nota/ })).toBeInTheDocument();

    await waitFor(
      () => expect(lastSaved()?.schema.blocks.map((b) => b.type)).toEqual(["short_text", "long_text", "email", "opinion_scale"]),
      { timeout: 20_000 },
    );
  });

  it("edita o título de uma pergunta e o título do formulário", async () => {
    const user = userEvent.setup();
    renderEditor();

    const title = screen.getByRole("textbox", { name: "Título da pergunta 1" });
    await user.clear(title);
    await user.type(title, "Como podemos te chamar?");
    const formTitle = screen.getByRole("textbox", { name: "Título do formulário" });
    await user.clear(formTitle);
    await user.type(formTitle, "Cadastro");

    await waitFor(
      () => {
        expect(lastSaved()?.schema.blocks[0].title).toBe("Como podemos te chamar?");
        expect(lastSaved()?.title).toBe("Cadastro");
      },
      { timeout: 20_000 },
    );
  });

  it("marca o campo como obrigatório pelo painel de configurações", async () => {
    const user = userEvent.setup();
    renderEditor();

    await user.click(screen.getByRole("textbox", { name: "Título da pergunta 2" }));
    const required = screen.getByRole("switch", { name: /resposta obrigatória/i });
    const before = required.getAttribute("aria-checked") === "true";
    await user.click(required);

    await waitFor(() => expect(lastSaved()?.schema.blocks[1].required).toBe(!before), { timeout: 20_000 });
  });

  it("exclui, desfaz e refaz", async () => {
    const user = userEvent.setup();
    renderEditor();

    const card = screen.getByRole("region", { name: "1. Texto curto" });
    await user.click(within(card).getByRole("button", { name: "Excluir" }));
    expect(questionTitles()).toEqual(["Qual é o seu e-mail?"]);
    await waitFor(() => expect(lastSaved()?.schema.blocks).toHaveLength(1), { timeout: 20_000 });

    await user.click(screen.getByRole("button", { name: "Desfazer" }));
    expect(questionTitles()).toEqual(["Qual é o seu nome?", "Qual é o seu e-mail?"]);

    await user.click(screen.getByRole("button", { name: "Refazer" }));
    expect(questionTitles()).toEqual(["Qual é o seu e-mail?"]);

    // Atalho de teclado fora de campos de texto.
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(questionTitles()).toEqual(["Qual é o seu nome?", "Qual é o seu e-mail?"]);
    await waitFor(() => expect(lastSaved()?.schema.blocks).toHaveLength(2), { timeout: 20_000 });
  });

  it("duplica um elemento", async () => {
    const user = userEvent.setup();
    renderEditor();

    const card = screen.getByRole("region", { name: "2. E-mail" });
    await user.click(within(card).getByRole("button", { name: "Duplicar" }));
    expect(questionTitles()).toEqual(["Qual é o seu nome?", "Qual é o seu e-mail?", "Qual é o seu e-mail?"]);
    await waitFor(() => {
      const ids = lastSaved()?.schema.blocks.map((b) => b.id) ?? [];
      expect(ids).toHaveLength(3);
      expect(new Set(ids).size).toBe(3);
    }, { timeout: 20_000 });
  });

  it("reordena arrastando pelo teclado (dnd-kit)", async () => {
    renderEditor();

    const handle = screen.getByRole("button", { name: "Arrastar pergunta 1" });
    handle.focus();
    // O dnd-kit mede os cartões em quadros de animação: espera entre as teclas.
    const press = (code: string, key: string) =>
      act(async () => {
        fireEvent.keyDown(document.activeElement ?? handle, { code, key });
        await new Promise((r) => setTimeout(r, 60));
      });
    await press("Space", " ");
    await press("ArrowDown", "ArrowDown");
    await press("Space", " ");

    await waitFor(() => expect(questionTitles()).toEqual(["Qual é o seu e-mail?", "Qual é o seu nome?"]));
    await waitFor(() => expect(lastSaved()?.schema.blocks.map((b) => b.title)).toEqual(["Qual é o seu e-mail?", "Qual é o seu nome?"]), {
      timeout: 20_000,
    });
  });

  it("aba Rastreamento: configura Pixel, eventos e Contact, e salva", async () => {
    const user = userEvent.setup();
    renderEditor();

    await user.click(screen.getByRole("tab", { name: /Rastreamento/ }));
    const pixel = screen.getByRole("textbox", { name: "ID do Pixel" });
    await user.type(pixel, "12ab34567890123"); // letras são descartadas
    expect(pixel).toHaveValue("1234567890123");
    await user.click(screen.getByRole("switch", { name: "Ativar rastreamento" }));
    expect(screen.getByText("Ativo")).toBeInTheDocument();
    expect(screen.getByText("Pixel associado")).toBeInTheDocument();

    await user.click(screen.getByRole("switch", { name: "Contact" }));
    await user.click(screen.getByRole("checkbox", { name: /Qual é o seu e-mail\?/ }));
    await user.click(screen.getByRole("switch", { name: "ViewContent" }));

    await waitFor(
      () =>
        expect(lastSaved()?.tracking).toMatchObject({
          pixelId: "1234567890123",
          enabled: true,
          requireConsent: true,
          events: { pageView: true, viewContent: false, lead: true, contact: true },
          contactBlockIds: [expect.any(String)],
        }),
      { timeout: 20_000 },
    );

    // O Pixel nunca é carregado no painel.
    expect(document.querySelector('script[src*="connect.facebook.net"]')).toBeNull();
    expect((window as { fbq?: unknown }).fbq).toBeUndefined();
  });
});
