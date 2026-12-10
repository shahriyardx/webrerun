"use client";

import { useEffect, useState } from "react";
import { FolderOpen, SlidersHorizontal, Users } from "lucide-react";
import { Tabs } from "radix-ui";

import { Badge } from "@/components/ui/badge";

const HASHES: Record<string, string> = { projects: "projects", team: "team", members: "team", settings: "settings" };

const trigger =
  "relative inline-flex items-center gap-2 pt-2.5 pb-3 text-sm font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:text-foreground data-[state=active]:font-semibold data-[state=active]:text-foreground [&>svg]:size-[18px] data-[state=active]:[&>svg]:text-primary after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:rounded-full after:bg-primary after:opacity-0 data-[state=active]:after:opacity-100";

/** Owner sections as line tabs; /admin#projects, #team and #settings open the matching tab. */
export function AdminTabs({ counts, projects, team, settings }: {
  counts: { projects: number; members: number }; projects: React.ReactNode; team: React.ReactNode; settings: React.ReactNode;
}) {
  const [tab, setTab] = useState("projects");

  useEffect(() => {
    const open = (href: string | null) => {
      const next = HASHES[href?.split("#")[1] ?? ""];
      if (next) setTab(next);
    };
    const onHash = () => open(location.hash);
    // Next.js links change the hash with pushState, which fires no hashchange.
    const onClick = (event: MouseEvent) => open((event.target as Element | null)?.closest?.("a[href^='/admin#']")?.getAttribute("href") ?? null);
    const frame = requestAnimationFrame(onHash);
    window.addEventListener("hashchange", onHash);
    document.addEventListener("click", onClick);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", onHash);
      document.removeEventListener("click", onClick);
    };
  }, []);

  const panel = "outline-none data-[state=inactive]:hidden";
  return (
    <Tabs.Root value={tab} onValueChange={(next) => {
      setTab(next);
      history.replaceState(history.state, "", "#" + next);
    }}>
      <Tabs.List aria-label="Administration sections" className="mb-[22px] flex flex-wrap gap-x-[26px] border-b border-foreground/9">
        <Tabs.Trigger value="projects" className={trigger}><FolderOpen />Projects<Badge variant="secondary">{counts.projects}</Badge></Tabs.Trigger>
        <Tabs.Trigger value="team" className={trigger}><Users />Team<Badge variant="secondary">{counts.members}</Badge></Tabs.Trigger>
        <Tabs.Trigger value="settings" className={trigger}><SlidersHorizontal />Workspace settings</Tabs.Trigger>
      </Tabs.List>
      {/* Panels stay mounted so unsaved edits survive switching tabs. */}
      <Tabs.Content value="projects" forceMount className={panel}>{projects}</Tabs.Content>
      <Tabs.Content value="team" forceMount className={panel}>{team}</Tabs.Content>
      <Tabs.Content value="settings" forceMount className={panel}>{settings}</Tabs.Content>
    </Tabs.Root>
  );
}
