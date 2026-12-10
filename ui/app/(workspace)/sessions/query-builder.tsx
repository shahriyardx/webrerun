"use client";

import { useState } from "react";
import { ChevronDown, Plus, Search, X } from "lucide-react";
import { cn } from "cn";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select } from "@/components/ui/select";
import {
  categories, conditionCount, conditionProblem, encodeQuery, fieldById, fields, isGroup, newCondition, operatorLabels,
  prune, queryLimits, updateAt, type Condition, type Group,
} from "@/lib/query";
import { barMenu, barMenuHeading } from "./filters";

const control = "h-8 rounded-[8px] bg-field px-2.5 text-[13px] shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_8%,transparent)] outline-none focus-visible:shadow-(--quiet-hover)";
const quiet = "h-8 rounded-[8px] px-2.5 text-[13px]";

function FieldPicker({ value, onPick }: { value: string; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const shown = fields.filter((field) => field.label.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); setSearch(""); }}>
      <PopoverTrigger className={cn(control, "inline-flex w-full items-center gap-2 text-left font-medium")}>
        <span className="truncate">{fieldById.get(value)?.label ?? "Choose a field"}</span>
        <ChevronDown className="ml-auto size-4 shrink-0 text-muted-foreground" aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={4} className={cn(barMenu, "w-[300px] p-1.5")}>
        <label className={cn(control, "mb-1 flex items-center gap-2")}>
          <Search className="size-4 text-muted-foreground" aria-hidden />
          <input type="search" aria-label="Search fields" placeholder="Search fields…" value={search} autoFocus
            onChange={(event) => setSearch(event.target.value)} className="min-w-0 flex-1 bg-transparent outline-none [&::-webkit-search-cancel-button]:hidden" />
        </label>
        <div role="listbox" aria-label="Fields" className="max-h-72 overflow-auto">
          {categories.map((category) => {
            const items = shown.filter((field) => field.category === category);
            if (!items.length) return null;
            return (
              <div key={category}>
                <p className={barMenuHeading}>{category}</p>
                {items.map((field) => (
                  <button key={field.id} type="button" role="option" aria-selected={field.id === value}
                    onClick={() => { onPick(field.id); setOpen(false); }}
                    className="flex h-[30px] w-full items-center rounded-[7px] px-2 text-left text-[13px] hover:bg-accent aria-selected:text-primary">
                    {field.label}
                  </button>
                ))}
              </div>
            );
          })}
          {!shown.length && <p className="px-2 py-2 text-[13px] text-muted-foreground">No matching fields.</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function ValueInput({ condition, onChange, invalid }: { condition: Condition; onChange: (next: Condition) => void; invalid: boolean }) {
  const field = fieldById.get(condition.f)!;
  if (field.bare?.includes(condition.o)) return <span aria-hidden className="text-[13px] text-muted-foreground">—</span>;
  if (field.kind === "choice") {
    const value = String(condition.v ?? "");
    const choices = value && !field.choices!.includes(value) ? [...field.choices!, value] : field.choices!;
    return <Select aria-label="Value" value={value || undefined} placeholder="Choose…" className={cn(control, "w-full")}
      options={choices.map((choice) => ({ value: choice, label: choice }))} onValueChange={(v) => onChange({ ...condition, v })} />;
  }
  const input = (label: string, value: string, set: (value: string) => void, placeholder?: string) => (
    <input aria-label={label} value={value} placeholder={placeholder} aria-invalid={invalid || undefined}
      inputMode={field.kind === "number" ? "numeric" : undefined} maxLength={queryLimits.text}
      onChange={(event) => set(event.target.value)}
      className={cn(control, "w-full min-w-0 aria-invalid:shadow-[0_0_0_1px_var(--destructive)]", field.mono && "font-mono text-[12.5px]")} />
  );
  const value = (text: string) => onChange({ ...condition, v: field.kind === "number" && text.trim() !== "" && !Number.isNaN(Number(text)) ? Number(text) : text });
  return (
    <span className="flex w-full items-center gap-1.5">
      {field.key && input("Property name", condition.k ?? "", (k) => onChange({ ...condition, k }), "plan")}
      {field.key && <span className="text-muted-foreground">=</span>}
      {input("Value", condition.v === undefined ? "" : String(condition.v), value, field.placeholder)}
      {field.unit && <span className="shrink-0 text-[12.5px] text-muted-foreground">{field.unit}</span>}
    </span>
  );
}

function ConditionRow({ condition, problem, onChange, onRemove }: {
  condition: Condition; problem: string | null; onChange: (next: Condition) => void; onRemove: () => void;
}) {
  const field = fieldById.get(condition.f);
  return (
    <div role="group" aria-label="Condition" className="grid grid-cols-[200px_160px_minmax(0,1fr)_32px] items-center gap-1.5">
      <FieldPicker value={condition.f} onPick={(id) => {
        const next = fieldById.get(id)!;
        onChange({ f: id, o: next.ops[0], ...(next.bare?.includes(next.ops[0]) ? {} : { v: "" }) });
      }} />
      <Select aria-label="Operator" value={condition.o} className={cn(control, "w-full")}
        options={(field?.ops ?? []).map((op) => ({ value: op, label: operatorLabels[op] }))}
        onValueChange={(o) => {
          const bare = field?.bare?.includes(o);
          onChange(bare ? { f: condition.f, o } : { ...condition, o, v: condition.v ?? "" });
        }} />
      <ValueInput condition={condition} invalid={!!problem} onChange={onChange} />
      <Button type="button" variant="ghost" size="icon" aria-label="Remove condition" className="size-8 text-muted-foreground hover:text-destructive" onClick={onRemove}>
        <X className="size-4" />
      </Button>
      {problem && <p className="col-start-3 -mt-0.5 text-xs text-destructive">{problem}</p>}
    </div>
  );
}

function GroupView({ group, path, level, full, showProblems, set }: {
  group: Group; path: number[]; level: number; full: boolean; showProblems: boolean;
  set: (path: number[], change: (node: Group | Condition) => Group | Condition | null) => void;
}) {
  const nested = level > 1;
  return (
    <div role={nested ? "group" : undefined} aria-label={nested ? "Condition group" : undefined}
      className={cn("grid gap-1.5", nested && "rounded-[10px] bg-surface-box p-2.5 shadow-(--hairline)")}>
      {nested && (
        <div className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
          <MatchSwitch group={group} onChange={(next) => set(path, () => next)} />
          <span>of these</span>
          <Button type="button" variant="ghost" size="icon" aria-label="Remove group" className="ml-auto size-7 hover:text-destructive" onClick={() => set(path, () => null)}>
            <X className="size-4" />
          </Button>
        </div>
      )}
      {group.c.map((node, index) => {
        const at = [...path, index];
        const joiner = index === 0 ? "Where" : group.m === "all" ? "And" : "Or";
        return (
          <div key={index} className="grid grid-cols-[44px_minmax(0,1fr)] items-start gap-1.5">
            <span className="pt-2 font-mono text-[11px] font-semibold text-muted-foreground uppercase">{joiner}</span>
            {isGroup(node)
              ? <GroupView group={node} path={at} level={level + 1} full={full} showProblems={showProblems} set={set} />
              : <ConditionRow condition={node} problem={showProblems ? conditionProblem(node) : null}
                  onChange={(next) => set(at, () => next)} onRemove={() => set(at, () => null)} />}
          </div>
        );
      })}
      <div className="flex gap-1.5 pl-[50px]">
        <Button type="button" variant="ghost" size="sm" className={quiet} disabled={full}
          onClick={() => set(path, (node) => ({ ...(node as Group), c: [...(node as Group).c, newCondition()] }))}>
          <Plus data-icon="inline-start" />Add condition
        </Button>
        {level < queryLimits.depth && (
          <Button type="button" variant="ghost" size="sm" className={quiet} disabled={full}
            onClick={() => set(path, (node) => ({ ...(node as Group), c: [...(node as Group).c, { m: "any", c: [newCondition()] }] }))}>
            <Plus data-icon="inline-start" />Add group
          </Button>
        )}
      </div>
    </div>
  );
}

function MatchSwitch({ group, onChange }: { group: Group; onChange: (next: Group) => void }) {
  const item = "h-6 rounded-[6px] px-2 text-[12.5px] font-medium text-muted-foreground aria-pressed:bg-surface aria-pressed:text-foreground aria-pressed:shadow-(--hairline)";
  return (
    <span className="inline-flex items-center gap-0.5 rounded-[8px] bg-field p-0.5">
      <button type="button" aria-pressed={group.m === "all"} className={item} onClick={() => onChange({ ...group, m: "all" })}>All</button>
      <button type="button" aria-pressed={group.m === "any"} className={item} onClick={() => onChange({ ...group, m: "any" })}>Any</button>
      <button type="button" aria-pressed={!!group.not} className={item} onClick={() => onChange({ ...group, not: !group.not || undefined })}>Not</button>
    </span>
  );
}

export function QueryBuilder({ initial, onApply, onCancel }: {
  initial: Group | null; onApply: (group: Group | null) => void; onCancel: () => void;
}) {
  const [root, setRoot] = useState<Group>(initial ?? { m: "all", c: [newCondition()] });
  const [showProblems, setShowProblems] = useState(false);
  const full = conditionCount(root) >= queryLimits.conditions;
  const set = (path: number[], change: (node: Group | Condition) => Group | Condition | null) =>
    setRoot((current) => updateAt(current, path, change as never));

  function apply() {
    const kept = prune(root);
    const problems: string[] = [];
    const walk = (group: Group) => group.c.forEach((node) => {
      if (isGroup(node)) walk(node);
      else if (conditionProblem(node)) problems.push(conditionProblem(node)!);
    });
    if (kept) walk(kept);
    if (problems.length || (kept && encodeQuery(kept).length > queryLimits.bytes)) {
      setShowProblems(true);
      return;
    }
    onApply(kept);
  }

  return (
    <section aria-label="Query builder" className={cn(barMenu, "mb-3 grid gap-3 bg-surface p-3.5")}>
      <div className="flex items-center gap-2 text-[13px]">
        <span>Sessions that match</span>
        <MatchSwitch group={root} onChange={setRoot} />
        <span>of these conditions</span>
        <span className="ml-auto text-xs text-muted-foreground">{conditionCount(root)} / {queryLimits.conditions} conditions</span>
      </div>
      <GroupView group={root} path={[]} level={1} full={full} showProblems={showProblems} set={set} />
      <div className="-mx-3.5 -mb-3.5 flex items-center justify-end gap-1.5 rounded-b-[12px] border-t bg-surface-box px-3.5 py-2.5">
        <Button type="button" variant="ghost" size="sm" className={quiet} onClick={onCancel}>Cancel</Button>
        <Button type="button" size="sm" className={quiet} onClick={apply}>Apply</Button>
      </div>
    </section>
  );
}
