import { Link } from "react-router";
import { AppWindow, CircleAlert, Clock, Laptop, Link2, Monitor, MousePointerClick, Network, Smartphone, Sparkles, Tablet, User, X, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

import { sessionQuery, type SessionFilters } from "@/lib/filters";
import { conditionChip, conditionCount, describeQuery, encodeQuery, fieldById, isGroup, prune, updateAt, type Condition, type Group, type QueryNode } from "@/lib/query";

// Mockup 28, option D: soft chips showing only the value, with an icon for the kind of filter.
// The full wording is the chip's tooltip and accessible name.
export const softChip = "inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-control bg-foreground/[0.06] pl-2.5 text-[12.5px] whitespace-nowrap text-foreground";
export const softRemove = "grid size-6 shrink-0 place-items-center rounded-item text-muted-foreground transition-colors outline-none hover:text-destructive focus-visible:text-destructive";
/** Chips shown before the rest fold into "+N more". */
const shownChips = 6;

const categoryIcons: Record<string, LucideIcon> = {
  "User": User, "Page & navigation": Link2, "Interaction": MousePointerClick, "Console & errors": CircleAlert,
  "Network": Network, "Custom events": Sparkles, "Session": Clock,
};
const deviceIcons: Record<string, LucideIcon> = { mobile: Smartphone, tablet: Tablet };

function iconFor(node: QueryNode): LucideIcon {
  const condition = isGroup(node) ? firstCondition(node) : node;
  if (!condition) return CircleAlert;
  if (condition.f === "device") return deviceIcons[String(condition.v)] ?? Monitor;
  if (condition.f === "browser") return AppWindow;
  if (condition.f === "os") return Laptop;
  return categoryIcons[fieldById.get(condition.f)?.category ?? ""] ?? CircleAlert;
}

function firstCondition(group: Group): Condition | undefined {
  for (const node of group.c) {
    const found = isGroup(node) ? firstCondition(node) : node;
    if (found) return found;
  }
}

/** A group's chip text: its conditions' short texts joined by "or" / "and". */
function groupText(group: Group): React.ReactNode {
  return group.c.map((node, index) => {
    const part = isGroup(node) ? <>({groupText(node)})</> : (() => {
      const { text, mono } = conditionChip(node);
      return <span className={cn(mono && "font-mono text-xs")}>{text}</span>;
    })();
    return (
      <span key={index} className="contents">
        {index > 0 && <span className="text-[11.5px] text-muted-foreground">{group.m === "all" ? "and" : "or"}</span>}
        {part}
      </span>
    );
  });
}

export function QueryTags({ query, filters, onEdit }: { query: Group; filters: SessionFilters; onEdit: () => void }) {
  const clear = "/sessions?" + sessionQuery({ ...filters, q: undefined });
  // Removing a chip drops that condition or group, then any group it leaves empty; nothing left clears the query.
  const without = (index: number) => {
    const next = prune(updateAt(query, [index], () => null));
    return "/sessions?" + sessionQuery({ ...filters, q: next ? encodeQuery(next) : undefined });
  };

  const chip = (node: QueryNode, text: React.ReactNode, full: string, href: string, key: number) => {
    const Icon = iconFor(node);
    return (
      <span key={key} className={softChip} title={full}>
        <button type="button" onClick={onEdit} aria-label={"Edit " + full} className="flex min-w-0 items-center gap-1.5 outline-none focus-visible:underline">
          <Icon className="size-[15px] shrink-0 text-muted-foreground" aria-hidden />
          <span className="flex min-w-0 items-center gap-1 truncate">{text}</span>
        </button>
        <Link to={href} aria-label={"Remove " + full} className={softRemove}><X className="size-[14px]" aria-hidden /></Link>
      </span>
    );
  };

  const summary = describeQuery(query);
  // A NOT at the top, or a top-level "any": the whole query is one chip.
  const one = query.not || query.m === "any";
  const nodes = one ? [] : query.c.slice(0, shownChips);
  return (
    <span role="group" aria-label={"Query: " + summary} className="contents">
      {one ? chip(query, <>{query.not && <span className="text-muted-foreground">Not</span>}{groupText(query)}</>, summary, clear, 0) :
        nodes.map((node, index) => {
          if (isGroup(node)) return chip(node, <>{node.not && <span className="text-muted-foreground">Not</span>}{groupText(node)}</>, describeQuery(node), without(index), index);
          const { text, mono } = conditionChip(node);
          return chip(node, <span className={cn("truncate", mono && "font-mono text-xs")}>{text}</span>, describeQuery({ m: "all", c: [node] }), without(index), index);
        })}
      {!one && query.c.length > nodes.length && (
        <button type="button" onClick={onEdit} className="h-7 rounded-control px-2 text-[12.5px] text-muted-foreground hover:text-foreground">
          +{query.c.length - nodes.length} more
        </button>
      )}
      {conditionCount(query) > 1 && (
        <Link to={clear} aria-label="Clear query" className="ml-1 text-[12.5px] text-muted-foreground transition-colors hover:text-destructive">Clear all</Link>
      )}
    </span>
  );
}
