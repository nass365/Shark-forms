"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarPlus, OctagonX, Play, Search, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Confirm } from "@/modules/core/components/confirm";
import { FormField, OptionSelect, useAction, useActionForm, type Option } from "@/modules/core/components/form-kit";
import { bookSlot, changeProspect, getBookingLink, recordCall, researchNow, saveSettings, sendHuman, setStopped } from "../actions";

export function ResearchButton({ disabled }: { disabled: boolean }) {
  const [pending, setPending] = useState(false);
  return (
    <Button disabled={disabled || pending} onClick={async () => {
      setPending(true);
      const r = await researchNow();
      setPending(false);
      if (r.ok) toast.success(r.data); else toast.error(r.error);
    }}>{pending ? <Spinner /> : <Search />} {pending ? "Pesquisando…" : "Pesquisar agora"}</Button>
  );
}

export function StopButton({ stopped }: { stopped: boolean }) {
  const [open, setOpen] = useState(false);
  const { pending, run } = useAction();
  return (
    <>
      <Button variant={stopped ? "outline" : "destructive"} onClick={() => setOpen(true)}>{stopped ? <Play /> : <OctagonX />} {stopped ? "Religar" : "Parar tudo"}</Button>
      <Confirm open={open} onOpenChange={setOpen} pending={pending} destructive={!stopped} action={stopped ? "Religar" : "Parar agora"} title={stopped ? "Religar a prospecção?" : "Parar toda a prospecção?"}
        description={stopped ? "O agente volta a pesquisar, enviar o que foi autorizado e responder." : "Nenhuma pesquisa, mensagem ou reunião nova sai pelo sistema, nem as escritas pela equipe. O que as clínicas enviarem continua sendo registrado."}
        onConfirm={() => run(() => setStopped(!stopped), stopped ? "Prospecção religada" : "Prospecção parada", () => setOpen(false))} />
    </>
  );
}

const OUTCOMES: Option[] = [
  { value: "no_answer", label: "Não atendeu" }, { value: "whatsapp", label: "Autorizou WhatsApp" }, { value: "email", label: "Autorizou e-mail" }, { value: "later", label: "Pediu para falar depois" },
  { value: "not_interested", label: "Sem interesse" }, { value: "opt_out", label: "Não quer ser contatada" },
];
export function CallForm({ id, phone, email }: { id: string; phone: string; email: string }) {
  const [outcome, setOutcome] = useState("no_answer");
  const { pending, onSubmit } = useActionForm((values) => recordCall(id, { ...values, outcome }), (message, form) => { toast.success(message); form.reset(); });
  const permit = outcome === "whatsapp" || outcome === "email";
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <FormField id="outcome" label="O que aconteceu na ligação"><OptionSelect id="outcome" items={OUTCOMES} value={outcome} onChange={setOutcome} /></FormField>
      {permit ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField id="who" label="Quem autorizou" hint="Nome e função. Fica como prova da autorização."><Input id="who" name="who" required minLength={2} maxLength={120} /></FormField>
          <FormField key={outcome} id="contact" label={outcome === "email" ? "E-mail autorizado" : "WhatsApp autorizado"}><Input id="contact" name="contact" required type={outcome === "email" ? "email" : "tel"} defaultValue={outcome === "email" ? email : phone} /></FormField>
        </div>
      ) : null}
      {outcome === "opt_out" ? <p className="text-sm text-muted-foreground">Telefone, e-mail e site entram na lista de não contatar. Não dá para desfazer pelo sistema.</p> : null}
      <FormField id="note" label="Anotação (opcional)"><Textarea id="note" name="note" rows={2} maxLength={500} /></FormField>
      <Button type="submit" disabled={pending}>{pending ? <Spinner /> : null} {permit ? "Registrar e enviar primeira mensagem" : "Registrar ligação"}</Button>
    </form>
  );
}

export function ReplyForm({ id, channels }: { id: string; channels: Option[] }) {
  const [channel, setChannel] = useState(channels[0].value);
  const { pending, onSubmit } = useActionForm((values) => sendHuman(id, channel as "whatsapp" | "email", values.body ?? ""), (_, form) => { toast.success("Mensagem enviada"); form.reset(); });
  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <Textarea name="body" required rows={3} maxLength={3000} aria-label="Mensagem" placeholder="Escreva como a equipe. O agente para de responder esta conversa." />
      <div className="flex flex-wrap gap-2">
        {channels.length > 1 ? <OptionSelect items={channels} value={channel} onChange={setChannel} label="Canal" className="w-40" /> : null}
        <Button type="submit" disabled={pending}>{pending ? <Spinner /> : <Send />} Enviar</Button>
      </div>
    </form>
  );
}

const CHANGES = {
  take: { label: "Assumir conversa", title: "Assumir a conversa?", text: "O agente para de responder esta clínica até você devolver.", done: "Conversa assumida", destructive: false },
  give: { label: "Devolver ao agente", title: "Devolver ao agente?", text: "Ele volta a responder as próximas mensagens. Se havia uma mensagem sem confirmação, confira antes no canal se ela chegou.", done: "Conversa devolvida", destructive: false },
  opt_out: { label: "Não contatar mais", title: "Colocar na lista de não contatar?", text: "Nenhum canal volta a ser usado com esta clínica. Não dá para desfazer pelo sistema.", done: "Clínica bloqueada", destructive: true },
  erase: { label: "Excluir dados", title: "Excluir os dados desta clínica?", text: "Apaga conversas, autorizações e o cadastro no CRM. Fica só um código que impede novo contato. Não dá para desfazer.", done: "Dados excluídos", destructive: true },
};
export function ChangeButton({ id, change }: { id: string; change: keyof typeof CHANGES }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const { pending, run } = useAction();
  const c = CHANGES[change];
  return (
    <>
      <Button variant={c.destructive ? "ghost" : "outline"} size="sm" className={c.destructive ? "text-destructive" : undefined} onClick={() => setOpen(true)}>{c.label}</Button>
      <Confirm open={open} onOpenChange={setOpen} pending={pending} destructive={c.destructive} action={c.label} title={c.title} description={c.text}
        onConfirm={() => run(() => changeProspect(id, change), c.done, () => { setOpen(false); if (change === "erase") router.push("/prospecting"); })} />
    </>
  );
}

export function BookingLinkButton({ id }: { id: string }) {
  return (
    <Button variant="outline" size="sm" onClick={async () => {
      const r = await getBookingLink(id);
      if (!r.ok) return void toast.error(r.error);
      try { await navigator.clipboard.writeText(r.data); toast.success("Link de agendamento copiado"); } catch { toast.info(r.data); }
    }}><CalendarPlus /> Copiar link de agendamento</Button>
  );
}

export type SettingsValues = {
  enabled: boolean; daily_target: number; searches_per_day: number; min_score: number; contacts_per_day: number; ufs: string[]; sender_name: string; offer: string; privacy_email: string | null;
  meeting_owner: string | null; meeting_minutes: number; meeting_from: number; meeting_to: number;
};
export function SettingsForm({ settings: s, people, ufs }: { settings: SettingsValues; people: Option[]; ufs: string[] }) {
  const [enabled, setEnabled] = useState(s.enabled);
  const [picked, setPicked] = useState(s.ufs);
  const { pending, errors, onSubmit } = useActionForm((values) => saveSettings({ ...values, enabled, ufs: picked }), () => toast.success("Regras salvas"));
  const number = (name: "daily_target" | "searches_per_day" | "min_score" | "contacts_per_day" | "meeting_from" | "meeting_to", label: string, min: number, max: number, hint?: string) => (
    <FormField id={name} label={label} hint={hint} errors={errors[name]}><Input id={name} name={name} type="number" min={min} max={max} defaultValue={s[name]} /></FormField>
  );
  return (
    <form onSubmit={onSubmit} className="space-y-8">
      <Label className="flex items-start gap-3 rounded-lg border p-4 font-normal"><Switch checked={enabled} onCheckedChange={setEnabled} aria-label="Prospecção ligada" /><span><span className="block font-medium">Prospecção ligada</span><span className="block text-sm text-muted-foreground">Pesquisa clínicas, envia só o que foi autorizado, responde e marca reuniões sozinha, dentro destes limites.</span></span></Label>
      <fieldset><legend className="mb-3 font-medium">Pesquisa</legend><div className="grid gap-4 sm:grid-cols-2">
        {number("daily_target", "Clínicas qualificadas por dia", 1, 100)}
        {number("min_score", "Nota mínima para qualificar", 30, 90, "De 0 a 100.")}
        {number("searches_per_day", "Consultas ao Google por dia", 1, 100, "Cada uma traz até 20 clínicas. O sistema para em 900 por mês, abaixo da faixa gratuita de 1.000.")}
      </div></fieldset>
      <fieldset><legend className="mb-1 font-medium">Estados</legend><p className="mb-3 text-sm text-muted-foreground">Nenhum marcado: Brasil inteiro.</p>
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-9">{ufs.map((uf) => <Label key={uf} className="flex items-center gap-2 font-normal"><Checkbox checked={picked.includes(uf)} onCheckedChange={(on) => setPicked((l) => (on ? [...l, uf] : l.filter((x) => x !== uf)))} />{uf}</Label>)}</div>
      </fieldset>
      <fieldset><legend className="mb-3 font-medium">Contato</legend><div className="grid gap-4 sm:grid-cols-2">
        <FormField id="sender_name" label="Nome de quem fala" errors={errors.sender_name}><Input id="sender_name" name="sender_name" defaultValue={s.sender_name} maxLength={80} /></FormField>
        <FormField id="offer" label="O que oferece" errors={errors.offer}><Input id="offer" name="offer" defaultValue={s.offer} maxLength={200} /></FormField>
        <FormField id="privacy_email" label="E-mail de privacidade" hint="Aparece na página pública sobre os dados. Obrigatório para ligar." errors={errors.privacy_email}><Input id="privacy_email" name="privacy_email" type="email" defaultValue={s.privacy_email ?? ""} /></FormField>
        {number("contacts_per_day", "Primeiros contatos por dia", 1, 100, "Mensagens de iniciativa nossa. Só em dia útil, das 9h às 18h.")}
      </div></fieldset>
      <fieldset><legend className="mb-3 font-medium">Reuniões</legend><div className="grid gap-4 sm:grid-cols-2">
        <FormField id="meeting_owner" label="Quem atende" errors={errors.meeting_owner}><OptionSelect id="meeting_owner" name="meeting_owner" defaultValue={s.meeting_owner ?? "none"} items={[{ value: "none", label: "A definir" }, ...people]} /></FormField>
        <FormField id="meeting_minutes" label="Duração" errors={errors.meeting_minutes}><OptionSelect id="meeting_minutes" name="meeting_minutes" defaultValue={String(s.meeting_minutes)} items={[15, 30, 45, 60].map((m) => ({ value: String(m), label: `${m} minutos` }))} /></FormField>
        {number("meeting_from", "Das (hora)", 7, 20)}
        {number("meeting_to", "Até (hora)", 8, 21, "Dias úteis, horário de Brasília.")}
      </div></fieldset>
      <Button type="submit" disabled={pending}>{pending ? <Spinner /> : null} Salvar regras</Button>
    </form>
  );
}

export function SlotPicker({ token, days }: { token: string; days: { label: string; slots: { at: number; label: string; full: string }[] }[] }) {
  const [chosen, setChosen] = useState<{ at: number; full: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const { pending, run } = useAction();
  if (done) return <p role="status" className="rounded-xl border bg-card p-6">Reunião marcada para <strong>{done}</strong> (horário de Brasília). Para mudar, abra este mesmo link e escolha outro horário.</p>;
  return (
    <div className="space-y-6">
      {days.map((day) => (
        <fieldset key={day.label}><legend className="mb-2 font-medium first-letter:uppercase">{day.label}</legend>
          <div className="flex flex-wrap gap-2">{day.slots.map((s) => <Button key={s.at} type="button" variant={chosen?.at === s.at ? "default" : "outline"} aria-pressed={chosen?.at === s.at} onClick={() => setChosen(s)}>{s.label}</Button>)}</div>
        </fieldset>
      ))}
      <Button size="lg" className="w-full" disabled={!chosen || pending} onClick={() => chosen && run(() => bookSlot(token, chosen.at), undefined, () => setDone(chosen.full))}>{pending ? <Spinner /> : null} {chosen ? `Confirmar ${chosen.full}` : "Escolha um horário"}</Button>
    </div>
  );
}
