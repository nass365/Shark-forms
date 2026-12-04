"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useEditor, useEditorStore } from "./context";
import { LIBRARY } from "./block-meta";

/** Botão "Adicionar" do canvas: insere após o elemento selecionado. */
export function AddElementMenu() {
  const store = useEditorStore();
  const hasWelcome = useEditor((s) => !!s.doc.schema.welcome);
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" className="rounded-full bg-card shadow-sm" />}>
        <Plus /> Adicionar elemento
      </PopoverTrigger>
      <PopoverContent className="w-[min(92vw,34rem)] p-3" align="center">
        <div className="grid gap-3 sm:grid-cols-2">
          {LIBRARY.map((group) => (
            <div key={group.group}>
              <p className="px-1.5 pb-1 text-[11px] font-medium text-muted-foreground">{group.group}</p>
              {group.items.map((item) => {
                const disabled = item.kind === "welcome" && hasWelcome;
                return (
                  <button
                    key={item.kind === "block" ? item.type : item.kind}
                    type="button"
                    disabled={disabled}
                    className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-sm hover:bg-muted disabled:opacity-40"
                    onClick={() => {
                      const s = store.getState();
                      if (item.kind === "block") s.addBlock(item.type);
                      else if (item.kind === "welcome") s.enableWelcome();
                      else s.addEnding();
                      setOpen(false);
                    }}
                  >
                    <span className={`flex size-6 items-center justify-center rounded-md ${item.tint}`}>
                      <item.icon className="size-3.5" />
                    </span>
                    {item.label}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
