"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import {
  Copy,
  ExternalLink,
  FileText,
  Globe,
  GlobeLock,
  Link2,
  MessageSquareText,
  MoreHorizontal,
  Pencil,
  PenTool,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { deleteForm, duplicateForm, publishForm, unpublishForm } from "@/actions/forms";
import type { FormListItem } from "@/lib/data";
import { CreateFormButton } from "@/components/forms/create-form-dialog";
import { EditFormDialog } from "@/components/forms/edit-form-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import { formatRelative, plural } from "@/lib/format";

function publicUrl(slug: string, siteUrl: string | null) {
  const base = siteUrl ?? (typeof window !== "undefined" ? window.location.origin : "");
  return `${base}/f/${slug}`;
}

type ClientOption = { value: string; label: string };

export function FormsList({ forms, siteUrl, clients }: { forms: FormListItem[]; siteUrl: string | null; clients: ClientOption[] }) {
  if (forms.length === 0) {
    return (
      <Empty className="border border-dashed bg-card py-16">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FileText />
          </EmptyMedia>
          <EmptyTitle>Nenhum formulário ainda</EmptyTitle>
          <EmptyDescription>Crie um formulário em branco ou comece a partir de um modelo.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="flex-row justify-center gap-2">
          <CreateFormButton label="Criar formulário" />
          <Button variant="outline" nativeButton={false} render={<Link href="/templates" />}>
            Ver modelos
          </Button>
        </EmptyContent>
      </Empty>
    );
  }

  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      <AnimatePresence initial={false}>
        {forms.map((form) => (
          <motion.div
            key={form.id}
            layout
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97 }}
            transition={{ duration: 0.18 }}
          >
            <FormCard form={form} siteUrl={siteUrl} clients={clients} />
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

function FormCard({ form, siteUrl, clients }: { form: FormListItem; siteUrl: string | null; clients: ClientOption[] }) {
  const [pending, startTransition] = useTransition();
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const published = form.status === "published";
  const router = useRouter();
  const editorHref = `/forms/${form.id}/edit`;

  function run(action: () => Promise<{ ok: boolean; error?: string }>, success: string) {
    startTransition(async () => {
      const result = await action();
      if (result.ok) toast.success(success);
      else toast.error(result.error ?? "Algo deu errado");
    });
  }

  async function copyLink() {
    if (!published) {
      toast.error("Publique o formulário para ativar o link público.");
      return;
    }
    try {
      await navigator.clipboard.writeText(publicUrl(form.slug, siteUrl));
      toast.success("Link copiado");
    } catch {
      toast.error("Não foi possível copiar o link");
    }
  }

  return (
    <>
      <Card className="group h-full transition-shadow hover:shadow-md data-[pending=true]:opacity-60" data-pending={pending}>
        <CardHeader>
          <div className="flex items-center gap-2">
            {published ? (
              <Badge className="bg-success/15 text-success">
                <span className="size-1.5 rounded-full bg-success" /> Publicado
              </Badge>
            ) : (
              <Badge variant="secondary">Rascunho</Badge>
            )}
            {pending ? <Spinner className="size-3.5 text-muted-foreground" /> : null}
          </div>
          <CardTitle className="line-clamp-1 pt-1 text-base">
            <Link href={editorHref} className="hover:underline">
              {form.title}
            </Link>
          </CardTitle>
          <CardDescription className="line-clamp-2 min-h-10">{form.description || "Sem descrição"}</CardDescription>
          <CardAction>
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Ações do formulário" />}>
                <MoreHorizontal />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuItem onClick={() => router.push(editorHref)}>
                  <PenTool /> Abrir editor
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setEditOpen(true)}>
                  <Pencil /> Editar detalhes
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => run(() => duplicateForm(form.id), "Formulário duplicado")}>
                  <Copy /> Duplicar
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {published ? (
                  <DropdownMenuItem onClick={() => run(() => unpublishForm(form.id), "Formulário despublicado")}>
                    <GlobeLock /> Despublicar
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem onClick={() => run(() => publishForm(form.id), "Formulário publicado")}>
                    <Globe /> Publicar
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem disabled={!published} onClick={copyLink}>
                  <Link2 /> Copiar link
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!published}
                  onClick={() => window.open(publicUrl(form.slug, siteUrl), "_blank", "noopener,noreferrer")}
                >
                  <ExternalLink /> Abrir página pública
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onClick={() => setDeleteOpen(true)}>
                  <Trash2 /> Excluir
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </CardAction>
        </CardHeader>

        <CardContent className="mt-auto space-y-1.5 text-sm text-muted-foreground">
          <p className="flex items-center gap-2">
            <FileText className="size-3.5" /> {plural(form.questionCount, "pergunta", "perguntas")}
          </p>
          <Link href={`/responses?form=${form.id}`} className="flex w-fit items-center gap-2 hover:text-foreground">
            <MessageSquareText className="size-3.5" /> {plural(form.responseCount, "resposta", "respostas")}
          </Link>
          <p className="truncate font-mono text-xs">/f/{form.slug}</p>
        </CardContent>

        <CardFooter className="justify-between gap-2 text-xs text-muted-foreground">
          <span suppressHydrationWarning>Atualizado {formatRelative(form.updatedAt)}</span>
          <div className="flex gap-1.5">
            {published ? (
              <Button variant="outline" size="icon-sm" aria-label="Copiar link" onClick={copyLink}>
                <Link2 />
              </Button>
            ) : null}
            <Button size="sm" nativeButton={false} render={<Link href={editorHref} />}>
              <PenTool /> Editar
            </Button>
          </div>
        </CardFooter>
      </Card>

      <EditFormDialog form={form} clients={clients} open={editOpen} onOpenChange={setEditOpen} />

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir “{form.title}”?</AlertDialogTitle>
            <AlertDialogDescription>
              O formulário e {plural(form.responseCount, "resposta", "respostas")} serão excluídos permanentemente. Esta ação não
              pode ser desfeita.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setDeleteOpen(false);
                run(() => deleteForm(form.id), "Formulário excluído");
              }}
            >
              Excluir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
