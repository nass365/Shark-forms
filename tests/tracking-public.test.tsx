// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createBlock } from "@/lib/form-schema/factory";
import { defaultDesignSettings, emptyFormSchema } from "@/lib/form-schema/schema";
import { parseTrackingSettings, type TrackingSettings } from "@/lib/tracking/settings";

/* O renderer real é testado em outro lugar; aqui ele vira dois botões que
 * simulam os ciclos de vida "formulário exibido" e "resposta concluída". */
type RendererProps = {
  onDisplayed?: () => void;
  onCompleted?: (i: { responseId: string | null; answers: Record<string, unknown> }) => void;
};
let rendererProps: RendererProps = {};
vi.mock("@/features/renderer/form-renderer", () => ({
  FormRenderer: (props: RendererProps) => {
    rendererProps = props;
    return <div data-testid="renderer" />;
  },
}));

const serverMirror = vi.fn();
let trackingProvider: () => unknown = () => null;
vi.mock("@/features/renderer/live-client", () => ({
  getSessionId: () => "sessao1234abcd",
  sendServerMetaEvent: (...args: unknown[]) => serverMirror(...args),
  setTrackingFields: (p: () => unknown) => {
    trackingProvider = p;
  },
}));

const { PublicForm } = await import("@/features/tracking/public-form");

const schema = emptyFormSchema();
const email = createBlock("email");
email.title = "Seu e-mail";
schema.blocks = [email];

/** Chamadas registradas no fbq (fila do snippet oficial, antes de o script carregar). */
function fbqCalls(): unknown[][] {
  return ((window.fbq?.queue ?? []) as unknown[][]).map((args) => Array.from(args));
}
const tracked = (name: string) => fbqCalls().filter((c) => c[0] === "track" && c[1] === name);

function renderForm(overrides: Partial<TrackingSettings> = {}, pixelId: string | null = "1234567890") {
  const tracking = parseTrackingSettings({ enabled: true, ...overrides });
  return render(
    <PublicForm
      schema={schema}
      design={defaultDesignSettings()}
      slug="avaliacao"
      token="tok"
      formTitle="Avaliação"
      pixelId={pixelId}
      tracking={tracking}
    />,
  );
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  delete window.fbq;
  delete window._fbq;
  document.head.querySelectorAll("script").forEach((s) => s.remove());
  serverMirror.mockClear();
  rendererProps = {};
});
afterEach(() => cleanup());

describe("Meta Pixel na página pública", () => {
  it("não carrega nada antes do consentimento; ao aceitar, init + PageView", async () => {
    const user = userEvent.setup();
    renderForm();
    act(() => rendererProps.onDisplayed?.());

    expect(document.querySelector('script[src*="connect.facebook.net"]')).toBeNull();
    expect(window.fbq).toBeUndefined();
    expect(trackingProvider()).toBeNull(); // servidor não recebe consentimento

    await user.click(await screen.findByRole("button", { name: "Aceitar" }));

    expect(document.querySelector('script[src="https://connect.facebook.net/en_US/fbevents.js"]')).not.toBeNull();
    expect(fbqCalls()).toContainEqual(["set", "autoConfig", false, "1234567890"]);
    expect(fbqCalls()).toContainEqual(["init", "1234567890"]);
    expect(tracked("PageView")).toHaveLength(1);
    expect(tracked("ViewContent")).toHaveLength(1);
    expect(tracked("ViewContent")[0][3]).toEqual({ eventID: "vc.sessao1234abcd" });
    expect(trackingProvider()).toEqual({ consent: true });
  });

  it("recusando, nenhum evento é enviado", async () => {
    const user = userEvent.setup();
    renderForm();
    act(() => rendererProps.onDisplayed?.());
    await user.click(await screen.findByRole("button", { name: "Recusar" }));
    act(() => rendererProps.onCompleted?.({ responseId: "r1", answers: {} }));
    expect(window.fbq).toBeUndefined();
    expect(localStorage.getItem("tracking_consent_v1")).toBe("denied");
  });

  it("não repete eventos em re-renderizações e não dispara Lead só por iniciar", () => {
    localStorage.setItem("tracking_consent_v1", "granted");
    const view = renderForm();
    act(() => rendererProps.onDisplayed?.());
    view.rerender(
      <PublicForm
        schema={schema}
        design={defaultDesignSettings()}
        slug="avaliacao"
        token="tok"
        formTitle="Avaliação"
        pixelId="1234567890"
        tracking={parseTrackingSettings({ enabled: true })}
      />,
    );
    act(() => rendererProps.onDisplayed?.());
    expect(tracked("PageView")).toHaveLength(1);
    expect(tracked("ViewContent")).toHaveLength(1);
    expect(fbqCalls().filter((c) => c[0] === "init")).toHaveLength(1);
    expect(tracked("Lead")).toHaveLength(0);

    act(() => rendererProps.onCompleted?.({ responseId: null, answers: {} })); // descartado pelo anti-spam
    expect(tracked("Lead")).toHaveLength(0);

    act(() => rendererProps.onCompleted?.({ responseId: "resp-1", answers: { [email.id]: "ana@exemplo.com" } }));
    act(() => rendererProps.onCompleted?.({ responseId: "resp-1", answers: { [email.id]: "ana@exemplo.com" } }));
    expect(tracked("Lead")).toHaveLength(1);
    expect(tracked("Lead")[0]).toEqual(["track", "Lead", { content_name: "Avaliação", content_category: "form" }, { eventID: "lead.resp-1" }]);
    expect(tracked("Contact")).toHaveLength(0); // Contact desligado por padrão
  });

  it("Contact só quando a pergunta de contato foi respondida; respostas nunca vão nos parâmetros", () => {
    localStorage.setItem("tracking_consent_v1", "granted");
    renderForm({ events: { pageView: true, viewContent: true, lead: true, contact: true }, contactBlockIds: [email.id] });

    act(() => rendererProps.onCompleted?.({ responseId: "resp-a", answers: {} }));
    expect(tracked("Contact")).toHaveLength(0);

    act(() => rendererProps.onCompleted?.({ responseId: "resp-b", answers: { [email.id]: "bia@exemplo.com" } }));
    expect(tracked("Contact")).toEqual([["track", "Contact", { content_name: "Avaliação", content_category: "form" }, { eventID: "contact.resp-b" }]]);
    expect(JSON.stringify(fbqCalls())).not.toContain("exemplo.com");
  });

  it("sem exigir consentimento, carrega direto; com rastreamento desligado ou sem ID, nada carrega", () => {
    renderForm({ requireConsent: false });
    expect(screen.queryByRole("region", { name: "Aviso de cookies" })).toBeNull();
    expect(tracked("PageView")).toHaveLength(1);
    cleanup();
    delete window.fbq;

    renderForm({ enabled: false });
    renderForm({}, null);
    act(() => rendererProps.onDisplayed?.());
    expect(window.fbq).toBeUndefined();
    expect(screen.queryByRole("button", { name: "Aceitar" })).toBeNull();
  });

  it("espelha PageView/ViewContent no servidor somente com Conversions API ligada", () => {
    localStorage.setItem("tracking_consent_v1", "granted");
    renderForm({ conversionsApi: true });
    act(() => rendererProps.onDisplayed?.());
    const pv = tracked("PageView")[0][3] as { eventID: string };
    expect(serverMirror).toHaveBeenCalledWith("avaliacao", "PageView", pv.eventID);
    expect(serverMirror).toHaveBeenCalledWith("avaliacao", "ViewContent", "vc.sessao1234abcd");
  });
});
