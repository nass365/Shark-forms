"use client";

import { useMemo, useState } from "react";
import { Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { useEditor, useEditorStore } from "./context";
import { LIBRARY, type LibraryItem } from "./block-meta";

export function ElementLibrary() {
  const store = useEditorStore();
  const hasWelcome = useEditor((s) => !!s.doc.schema.welcome);
  const [query, setQuery] = useState("");

  const groups = useMemo(() => {
    const q = query.trim().toLocaleLowerCase("pt-BR");
    if (!q) return LIBRARY;
    return LIBRARY.map((g) => ({
      ...g,
      items: g.items.filter((i) => `${i.label} ${i.description}`.toLocaleLowerCase("pt-BR").includes(q)),
    })).filter((g) => g.items.length > 0);
  }, [query]);

  function add(item: LibraryItem) {
    const s = store.getState();
    if (item.kind === "block") {
      s.addBlock(item.type);
    } else if (item.kind === "welcome") {
      if (hasWelcome) toast.info("O formulário já tem uma tela de boas-vindas");
      s.enableWelcome();
    } else {
      s.addEnding();
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-3 border-b p-3">
        <p className="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Elementos</p>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar elemento" className="h-8 pl-8 text-sm" aria-label="Buscar elemento" />
        </div>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-2">
        {groups.map((group) => (
          <div key={group.group} className="space-y-0.5">
            <p className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">{group.group}</p>
            {group.items.map((item) => {
              const disabled = item.kind === "welcome" && hasWelcome;
              return (
                <button
                  key={item.kind === "block" ? item.type : item.kind}
                  type="button"
                  onClick={() => add(item)}
                  data-disabled={disabled}
                  className="group flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-muted data-[disabled=true]:opacity-50"
                  aria-label={`Adicionar ${item.label}`}
                  title={item.description}
                >
                  <span className={`flex size-7 shrink-0 items-center justify-center rounded-md ${item.tint}`}>
                    <item.icon className="size-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{item.label}</span>
                  </span>
                  <Plus className="size-3.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                </button>
              );
            })}
          </div>
        ))}
        {groups.length === 0 ? <p className="px-2 py-6 text-center text-sm text-muted-foreground">Nenhum elemento encontrado</p> : null}
      </div>
    </div>
  );
}
