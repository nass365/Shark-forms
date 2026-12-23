"use client";

import { useEffect, useTransition } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import { updateFormDetails } from "@/actions/forms";
import type { FormListItem } from "@/lib/data";
import { formDetailsSchema, type FormDetailsInput } from "@/lib/validation/forms";
import { OptionSelect } from "@/modules/core/components/form-kit";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";

/**
 * Edita os dados do formulário (título, descrição, link e Meta Pixel).
 * A edição das perguntas fica no editor visual, na próxima etapa.
 */
export function EditFormDialog({
  form,
  clients,
  open,
  onOpenChange,
}: {
  form: FormListItem;
  clients: { value: string; label: string }[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [pending, startTransition] = useTransition();
  const defaults: FormDetailsInput = {
    title: form.title,
    description: form.description ?? "",
    slug: form.slug,
    metaPixelId: form.metaPixelId ?? "",
    clientId: form.clientId,
  };

  const rhf = useForm<FormDetailsInput>({ resolver: zodResolver(formDetailsSchema), defaultValues: defaults });
  const { errors } = rhf.formState;

  useEffect(() => {
    if (open) rhf.reset(defaults);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const onSubmit = rhf.handleSubmit((values) =>
    startTransition(async () => {
      const result = await updateFormDetails(form.id, values);
      if (!result.ok) {
        const slugError = result.fieldErrors?.slug?.[0];
        if (slugError) rhf.setError("slug", { message: slugError });
        toast.error(result.error);
        return;
      }
      toast.success("Alterações salvas");
      onOpenChange(false);
    }),
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={onSubmit} className="space-y-6" noValidate>
          <DialogHeader>
            <DialogTitle>Editar formulário</DialogTitle>
            <DialogDescription>Dados gerais, link público e rastreamento.</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field data-invalid={!!errors.title}>
              <FieldLabel htmlFor={`title-${form.id}`}>Título</FieldLabel>
              <Input id={`title-${form.id}`} {...rhf.register("title")} />
              <FieldError errors={[errors.title]} />
            </Field>
            <Field data-invalid={!!errors.description}>
              <FieldLabel htmlFor={`desc-${form.id}`}>Descrição</FieldLabel>
              <Textarea id={`desc-${form.id}`} rows={3} {...rhf.register("description")} />
              <FieldError errors={[errors.description]} />
            </Field>
            <Field data-invalid={!!errors.clientId}>
              <FieldLabel htmlFor={`client-${form.id}`}>Cliente</FieldLabel>
              <Controller
                control={rhf.control}
                name="clientId"
                render={({ field }) => <OptionSelect id={`client-${form.id}`} items={clients} value={field.value ?? form.clientId} onChange={field.onChange} />}
              />
              <FieldDescription>As respostas viram leads no CRM deste cliente.</FieldDescription>
              <FieldError errors={[errors.clientId]} />
            </Field>
            <Field data-invalid={!!errors.slug}>
              <FieldLabel htmlFor={`slug-${form.id}`}>Link público</FieldLabel>
              <div className="flex items-center rounded-lg border border-input focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
                <span className="pl-2.5 text-sm text-muted-foreground">/f/</span>
                <Input
                  id={`slug-${form.id}`}
                  className="border-0 pl-0.5 shadow-none focus-visible:ring-0"
                  {...rhf.register("slug")}
                />
              </div>
              <FieldDescription>
                {form.status === "published"
                  ? "Atenção: alterar o link quebra o endereço que você já compartilhou."
                  : "Letras minúsculas, números e hífens."}
              </FieldDescription>
              <FieldError errors={[errors.slug]} />
            </Field>
            <Field data-invalid={!!errors.metaPixelId}>
              <FieldLabel htmlFor={`pixel-${form.id}`}>Meta Pixel ID</FieldLabel>
              <Input id={`pixel-${form.id}`} inputMode="numeric" placeholder="Opcional" {...rhf.register("metaPixelId")} />
              <FieldDescription>Para enviar os eventos, ative o rastreamento na aba Rastreamento do editor.</FieldDescription>
              <FieldError errors={[errors.metaPixelId]} />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? <Spinner /> : null} Salvar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
