import { Suspense } from "react";
import { redirect } from "next/navigation";

export default function ClientPage({ params }: { params: Promise<{ slug: string }> }) {
  return (
    <Suspense>
      <ToPipeline params={params} />
    </Suspense>
  );
}

async function ToPipeline({ params }: { params: Promise<{ slug: string }> }): Promise<null> {
  redirect(`/c/${(await params).slug}/pipeline`);
}
