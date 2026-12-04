"use client";

import { GitBranch, Palette, Radar, SlidersHorizontal } from "lucide-react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useEditor, useEditorStore } from "./context";
import type { EditorPanel } from "./store";
import { ElementSettings } from "./element-settings";
import { LogicPanel } from "./logic-panel";
import { DesignPanel } from "./design-panel";
import { TrackingPanel } from "./tracking-panel";

export function Inspector() {
  const store = useEditorStore();
  const panel = useEditor((s) => s.panel);
  const isBlock = useEditor((s) => s.doc.schema.blocks.some((b) => b.id === s.selectedId));
  const logicCount = useEditor((s) => s.doc.schema.logic.filter((r) => r.from === s.selectedId).length);
  const trackingOn = useEditor((s) => s.doc.tracking.enabled && !!s.doc.tracking.pixelId);
  const active: EditorPanel = panel === "logic" && !isBlock ? "element" : panel;

  return (
    <div className="flex h-full flex-col">
      <div className="border-b p-2">
        <Tabs value={active} onValueChange={(v) => store.getState().setPanel(v as EditorPanel)}>
          <TabsList className="grid w-full grid-cols-4">
            <TabsTrigger value="element" className="gap-1 px-1 text-[11px]">
              <SlidersHorizontal className="size-3.5" /> Elemento
            </TabsTrigger>
            <TabsTrigger value="logic" className="gap-1 px-1 text-[11px]" disabled={!isBlock}>
              <GitBranch className="size-3.5" /> Lógica
              {logicCount > 0 ? <span className="rounded-full bg-primary px-1.5 text-[10px] leading-4 text-primary-foreground">{logicCount}</span> : null}
            </TabsTrigger>
            <TabsTrigger value="design" className="gap-1 px-1 text-[11px]">
              <Palette className="size-3.5" /> Design
            </TabsTrigger>
            <TabsTrigger value="tracking" className="gap-1 px-1 text-[11px]" title="Rastreamento">
              <Radar className="size-3.5" /> Rastreamento
              {trackingOn ? <span className="size-1.5 shrink-0 rounded-full bg-success" aria-label="ativo" /> : null}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>
      <div className="flex-1 overflow-y-auto">
        {active === "element" ? <ElementSettings /> : null}
        {active === "logic" ? <LogicPanel /> : null}
        {active === "design" ? <DesignPanel /> : null}
        {active === "tracking" ? <TrackingPanel /> : null}
      </div>
    </div>
  );
}
