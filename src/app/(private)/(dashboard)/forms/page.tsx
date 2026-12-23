import { Suspense } from "react";
import type { Metadata } from "next";
import { PageHeader } from "@/components/app/page-header";
import { CreateFormButton } from "@/components/forms/create-form-dialog";
import { FormsList } from "@/components/forms/forms-list";
import { Skeleton } from "@/components/ui/skeleton";
import { requireAgency } from "@/lib/auth";
import { listForms } from "@/lib/data";
import { getConfiguredSiteUrl } from "@/lib/env";

export const metadata: Metadata = { title: "Meus formulários" };

export default function FormsPage() {
  return (
    <div className="space-y-8">
      <PageHeader
        title="Meus formulários"
        description="Crie, publique e gerencie seus formulários."
        actions={<CreateFormButton />}
      />
      <Suspense fallback={<FormsSkeleton />}>
        <FormsData />
      </Suspense>
    </div>
  );
}

async function FormsData() {
  const [forms, { access }] = await Promise.all([listForms(), requireAgency()]);
  const clients = access.map((c) => ({ value: c.clientId, label: c.kind === "agency" ? `${c.name} (comercial)` : c.name }));
  return <FormsList forms={forms} siteUrl={getConfiguredSiteUrl()} clients={clients} />;
}

function FormsSkeleton() {
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: 6 }).map((_, i) => (
        <Skeleton key={i} className="h-48 rounded-xl" />
      ))}
    </div>
  );
}
