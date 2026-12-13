import { useId, useState } from "react";
import { Controller, useForm, type FieldError, type UseFormReturn } from "react-hook-form";
import {
  AtSign, Check, CircleCheck, Copy, Crown, Ellipsis, Eye, EyeOff, FolderOpen, Infinity as AllProjects, Info, KeyRound, Lock, Mail, Minus, Plus,
  Search, ShieldUser, Trash2, TriangleAlert, User, UserMinus, UserPlus, UserX,
} from "lucide-react";
import { Dialog } from "radix-ui";
import { cn } from "@/lib/utils";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { IconTile, type TileTone } from "@/components/ui/icon-tile";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { floatingSurface } from "@/components/ui/menu-styles";
import { Select } from "@/components/ui/select";
import { FieldMessage, invalid, useZodForm } from "@/lib/form";
import { roleLabels, type Member, type Project, type Role, type Settings } from "@/lib/models";
import { addMember, deleteUser, removeMember, resetPassword, saveMemberAccess, saveSettings, type FormState } from "./actions";
import { accessSchema, memberSchema, passwordSchema, settingFields, settingsSchema, userDeleteSchema } from "./form-data";
import {
  Feedback, FooterStatus, IconInput, Row, Section, SectionFooter, SectionHeader, Segmented, SettingRow,
  fieldLabel, fieldSurface, hint, noSpinner, smallTile,
} from "./parts";

type ProjectOption = Pick<Project, "id" | "name">;

const SOLID_DESTRUCTIVE =
  "bg-destructive bg-linear-to-b from-white/14 to-black/5 text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.2),0_1px_2px_rgb(0_0_0/0.15)] hover:bg-destructive/90 hover:text-white dark:bg-destructive dark:text-[oklch(0.145_0_0)] dark:hover:bg-destructive/90";

// ---------- Recording settings ----------

const field = Object.fromEntries(settingFields.map((setting) => [setting.name, setting])) as {
  [K in (typeof settingFields)[number]["name"]]: Extract<(typeof settingFields)[number], { name: K }>;
};

type Setting = (typeof settingFields)[number];

function Stepper({ setting, form, id }: { setting: Setting; form: UseFormReturn<Settings>; id: string }) {
  const { name, label, min, max, unit } = setting;
  // Like input.stepUp(): whole steps, kept inside the range.
  const step = (by: number) => {
    const value = form.getValues(name);
    const next = Number.isFinite(value) ? Math.round(value) + by : min;
    form.setValue(name, Math.min(max, Math.max(min, next)), { shouldDirty: true, shouldValidate: true });
  };
  const button = "grid h-full w-[38px] place-items-center rounded-control text-muted-foreground transition-colors hover:text-primary [&_svg]:size-[18px]";
  return (
    <div className={cn("inline-flex h-10 w-fit items-center rounded-control", fieldSurface)}>
      <button type="button" className={button} aria-label={"Decrease " + label.toLowerCase()} onClick={() => step(-1)}><Minus /></button>
      <input type="number" aria-label={label + " (" + unit + ")"} {...invalid(id, form.formState.errors[name])} {...form.register(name, { valueAsNumber: true })}
        className={cn("w-14 bg-transparent text-center font-mono text-sm font-medium tabular-nums outline-none", noSpinner)} />
      <span className="pr-1 text-[13px] text-muted-foreground">{unit === "minutes" ? "min" : unit}</span>
      <button type="button" className={button} aria-label={"Increase " + label.toLowerCase()} onClick={() => step(1)}><Plus /></button>
    </div>
  );
}

const range = ({ min, max, unit }: Setting) => min.toLocaleString("en") + " to " + max.toLocaleString("en") + " " + unit;

export function SettingsForm({ settings }: { settings: Settings }) {
  const id = useId();
  const [state, setState] = useState<FormState>({});
  const form = useZodForm(settingsSchema, settings);
  const { errors, isSubmitting: pending } = form.formState;
  const submit = form.handleSubmit(async (values) => setState(await saveSettings(values)));
  const message = (setting: Setting) => <FieldMessage id={id + setting.name} error={errors[setting.name]} />;
  const single = (setting: Setting) => (
    <div>
      <div className="flex flex-wrap items-center gap-3.5">
        <Stepper setting={setting} form={form} id={id + setting.name} />
        <span className={hint}>{range(setting)}</span>
      </div>
      {message(setting)}
    </div>
  );
  return (
    <Section>
      <SectionHeader title="Recording settings" description="These limits apply to all projects." />
      <form onSubmit={submit} noValidate>
        <Row title="Retention" description="Ended sessions older than this are deleted automatically.">{single(field.retention_days)}</Row>
        <Row title="Idle timeout" description="A session ends after this long without activity.">{single(field.idle_minutes)}</Row>
        <Row title="Recording parts" description="Long sessions are uploaded in parts. A part closes at whichever limit comes first.">
          <div className="grid max-w-[520px] gap-3.5 sm:grid-cols-2">
            {[field.part_minutes, field.part_mb].map((setting) => (
              <div key={setting.name}>
                <span className={fieldLabel}>{setting.label}</span>
                <Stepper setting={setting} form={form} id={id + setting.name} />
                {message(setting)}
                <p className={cn(hint, "mt-1.5")}>{range(setting)}</p>
              </div>
            ))}
          </div>
        </Row>
        <Row title="Session cap" description="Recording stops once a single session reaches this size.">{single(field.session_mb)}</Row>
        <SectionFooter actions={<Button type="submit" size="sm" disabled={pending}><Check data-icon="inline-start" />{pending ? "Saving…" : "Save settings"}</Button>}>
          <FooterStatus state={state} />
        </SectionFooter>
      </form>
    </Section>
  );
}

// ---------- Members (mockup 19, option A) ----------

const ROLES: Record<Role, { tone: TileTone; dot: string; icon: React.ReactNode; description: string }> = {
  owner: { tone: "violet", dot: "bg-violet-500", icon: <Crown className="text-white" />, description: "Everything, including members and workspace settings. Sees all projects." },
  admin: { tone: "primary", dot: "bg-primary", icon: <ShieldUser className="text-white" />, description: "Recording settings, source maps and data deletion for their projects." },
  viewer: { tone: "teal", dot: "bg-teal-500", icon: <Eye className="text-white" />, description: "Watches sessions and errors in their projects." },
};

const roleOptions = (Object.keys(roleLabels) as Role[]).map((role) => ({
  value: role, label: roleLabels[role], description: ROLES[role].description,
  icon: <IconTile tone={ROLES[role].tone}>{ROLES[role].icon}</IconTile>,
}));

const AVATAR_COLORS = ["#6366f1", "#ec4899", "#14b8a6", "#f59e0b", "#8b5cf6", "#0ea5e9", "#10b981", "#ef4444"];

function Avatar({ email }: { email: string }) {
  const color = AVATAR_COLORS[[...email].reduce((sum, char) => sum + char.charCodeAt(0), 0) % AVATAR_COLORS.length];
  return (
    <span aria-hidden className="grid size-[34px] shrink-0 place-items-center rounded-full text-[12.5px] font-semibold text-white" style={{ background: color }}>
      {email.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase()}
    </span>
  );
}

const addedDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const addedDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

function added(createdAt?: string) {
  if (!createdAt) return "";
  const day = new Date(createdAt);
  if (Number.isNaN(day.getTime())) return "";
  return "Added " + (day.getFullYear() === new Date().getFullYear() ? addedDay : addedDate).format(day);
}

/** A first password the owner can read out or paste: 12 letters and digits in groups of four. */
export function newPassword() {
  const letters = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const chars = [...bytes].map((byte) => letters[byte % letters.length]);
  return [chars.slice(0, 4), chars.slice(4, 8), chars.slice(8)].map((group) => group.join("")).join("-");
}

/** A centered dialog in the mockup's style: header, body, and a footer with the actions on the right. */
function Modal({ open, onOpenChange, title, description, children }: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; description: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/45 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Dialog.Content className={cn(floatingSurface, "fixed top-[12vh] left-1/2 z-50 max-h-[80vh] w-[520px] max-w-[calc(100vw-2rem)] -translate-x-1/2 overflow-auto")}>
          <div className="px-[22px] pt-5 pb-1">
            <Dialog.Title className="text-[17px] font-semibold tracking-[-0.01em]">{title}</Dialog.Title>
            <Dialog.Description className="mt-1 text-[13px] text-muted-foreground">{description}</Dialog.Description>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const modalBody = "grid gap-4 px-[22px] pt-4 pb-5";
const modalFooter = "flex items-center gap-2 border-t border-foreground/7 bg-surface-box py-3 pr-4 pl-[22px] text-[12.5px] text-muted-foreground [&>svg]:size-4 [&>svg]:shrink-0";

function ProjectPicker({ projects, value, onChange }: { projects: ProjectOption[]; value: string[]; onChange: (ids: string[]) => void }) {
  if (!projects.length) return <p className="text-sm text-muted-foreground">No projects yet.</p>;
  return (
    <div className="flex flex-wrap gap-2">
      {projects.map((project) => (
        <label key={project.id} className="flex h-8 cursor-pointer items-center gap-2 rounded-control pr-3 pl-2.5 text-[13px] font-medium shadow-(--quiet-ring) transition has-data-[state=checked]:shadow-[0_0_0_1.5px_var(--primary)]">
          <Checkbox checked={value.includes(project.id)} className="size-4 rounded-[5px]"
            onCheckedChange={(checked) => onChange(checked ? [...value, project.id] : value.filter((id) => id !== project.id))} />
          {project.name}
        </label>
      ))}
    </div>
  );
}

function AddMemberDialog({ projects, open, onOpenChange }: { projects: ProjectOption[]; open: boolean; onOpenChange: (open: boolean) => void }) {
  const id = useId();
  const [copied, setCopied] = useState(false);
  const [state, setState] = useState<FormState>({});
  const form = useZodForm(memberSchema, { email: "", password: newPassword(), role: "viewer", project_ids: [] });
  const { errors, isSubmitting: pending } = form.formState;
  const [role, password] = form.watch(["role", "password"]);
  const submit = form.handleSubmit(async (values) => {
    const next = await addMember(values);
    // The only conflict here is an email that already has an account.
    if (next.status === 409) form.setError("email", { message: "A member with this email already exists." }, { shouldFocus: true });
    else setState(next);
    if (!next.error) {
      form.reset({ email: "", password: newPassword(), role: "viewer", project_ids: [] });
      onOpenChange(false);
    }
  });

  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Add member" description="WebRerun sends no email. Share the password with them yourself.">
      <form onSubmit={submit} noValidate>
        <div className={modalBody}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={id + "-email"} className={fieldLabel}>Email</label>
              <IconInput id={id + "-email"} icon={<Mail />} type="email" autoComplete="off" placeholder="name@example.com"
                {...invalid(id + "-email", errors.email)} {...form.register("email")} />
              <FieldMessage id={id + "-email"} error={errors.email} />
            </div>
            <div>
              <label htmlFor={id + "-password"} className={fieldLabel}>First password</label>
              <IconInput id={id + "-password"} autoComplete="off" spellCheck={false} inputClassName="font-mono text-[13px]" className="pr-1.5"
                {...invalid(id + "-password", errors.password)} {...form.register("password")}>
                <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs text-primary" onClick={() => {
                  form.setValue("password", newPassword(), { shouldValidate: form.formState.isSubmitted });
                  setCopied(false);
                }}>New</Button>
                <Button type="button" variant="ghost" size="icon-sm" aria-label={copied ? "Password copied" : "Copy password"} title="Copy password"
                  onClick={() => void navigator.clipboard?.writeText(password).then(() => setCopied(true), () => undefined)}>
                  {copied ? <Check className="text-success" /> : <Copy />}
                </Button>
              </IconInput>
              <FieldMessage id={id + "-password"} error={errors.password} />
            </div>
          </div>
          <fieldset>
            <legend className={fieldLabel}>Role</legend>
            <div className="grid gap-2">
              {(Object.keys(roleLabels) as Role[]).map((value) => (
                <label key={value} className="grid cursor-pointer grid-cols-[18px_minmax(0,1fr)] gap-2.5 rounded-control px-3 py-[11px] shadow-[0_0_0_1px_color-mix(in_srgb,var(--foreground)_10%,transparent)] transition has-checked:bg-primary/10 has-checked:shadow-[0_0_0_1.5px_var(--primary)]">
                  <input type="radio" value={value} {...form.register("role")}
                    className="mt-0.5 size-4 cursor-pointer appearance-none rounded-full shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--foreground)_30%,transparent)] outline-none checked:shadow-[inset_0_0_0_4.5px_var(--primary)] focus-visible:ring-3 focus-visible:ring-ring/50" />
                  <span>
                    <b className="flex items-center gap-2 text-[13.5px] font-medium"><span className={cn("size-[7px] rounded-full", ROLES[value].dot)} />{roleLabels[value]}</b>
                    <small className="block text-[12.5px] text-muted-foreground">{ROLES[value].description}</small>
                  </span>
                </label>
              ))}
            </div>
            <FieldMessage id={id + "-role"} error={errors.role} />
          </fieldset>
          <div>
            <span className={fieldLabel}>Projects</span>
            {role === "owner" ? <p className="text-sm text-muted-foreground">Owners see all projects.</p>
              : <Controller control={form.control} name="project_ids" render={({ field }) => (
                <ProjectPicker projects={projects} value={field.value} onChange={field.onChange} />
              )} />}
            <FieldMessage id={id + "-projects"} error={errors.project_ids as FieldError | undefined} />
          </div>
        </div>
        <div className={modalFooter}>
          <FooterStatus state={state}><Info />They can change it under Account.</FooterStatus>
          <div className="ml-auto flex gap-2">
            <Dialog.Close asChild><Button type="button" variant="ghost" size="sm">Cancel</Button></Dialog.Close>
            <Button type="submit" size="sm" disabled={pending}>{pending ? "Adding…" : "Add member"}</Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

function ProjectsDialog({ member, projects, open, onOpenChange }: { member: Member; projects: ProjectOption[]; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [state, setState] = useState<FormState>({});
  const form = useZodForm(accessSchema, { role: member.role || "viewer", project_ids: member.project_ids ?? [] });
  const { errors, isSubmitting: pending } = form.formState;
  const submit = form.handleSubmit(async (access) => {
    const next = await saveMemberAccess(member.id, access);
    setState(next);
    if (!next.error) onOpenChange(false);
  });
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Change projects" description={<>The projects {member.traits.email} can see.</>}>
      <form onSubmit={submit} noValidate>
        <div className={modalBody}>
          <div>
            <Controller control={form.control} name="project_ids" render={({ field }) => (
              <ProjectPicker projects={projects} value={field.value} onChange={field.onChange} />
            )} />
            <FieldMessage id={member.id + "-projects"} error={errors.project_ids as FieldError | undefined} />
          </div>
        </div>
        <div className={modalFooter}>
          <FooterStatus state={state}><Info />Owners always see all projects.</FooterStatus>
          <div className="ml-auto flex gap-2">
            <Dialog.Close asChild><Button type="button" variant="ghost" size="sm">Cancel</Button></Dialog.Close>
            <Button type="submit" size="sm" disabled={pending}>{pending ? "Saving…" : "Save projects"}</Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

/** Mockup 18, frame D: the owner sets a new password for a member. */
function PasswordDialog({ member, open, onOpenChange }: { member: Member; open: boolean; onOpenChange: (open: boolean) => void }) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const [state, setState] = useState<FormState>({});
  const form = useZodForm(passwordSchema, { password: "" });
  const { errors, isSubmitting: pending } = form.formState;
  const submit = form.handleSubmit(async ({ password }) => setState(await resetPassword(member.id, password)));
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="Set new password"
      description={<>For {member.traits.email}. They are signed out everywhere, and their passkeys are removed too. Share the new password with them yourself.</>}>
      <form onSubmit={submit} noValidate>
        <div className={modalBody}>
          <div>
            <label htmlFor={id} className={fieldLabel}>New password</label>
            <IconInput id={id} icon={<Lock />} type={shown ? "text" : "password"} autoComplete="new-password" placeholder="8 to 72 characters"
              {...invalid(id, errors.password)} {...form.register("password")}>
              <Button type="button" variant="ghost" size="icon-sm" className="-mr-2.5" aria-label={shown ? "Hide password" : "Show password"}
                onClick={() => setShown(!shown)}>{shown ? <EyeOff /> : <Eye />}</Button>
            </IconInput>
            <FieldMessage id={id} error={errors.password} />
          </div>
        </div>
        <div className={modalFooter}>
          <FooterStatus state={state}><KeyRound />8 to 72 characters.</FooterStatus>
          <div className="ml-auto flex gap-2">
            <Dialog.Close asChild><Button type="button" variant="ghost" size="sm">{state.message ? "Close" : "Cancel"}</Button></Dialog.Close>
            <Button type="submit" size="sm" disabled={pending}>{pending ? "Saving…" : "Save password"}</Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

function ProjectChips({ member, projects }: { member: Member; projects: ProjectOption[] }) {
  if (member.role === "owner") {
    return <span className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground"><AllProjects className="size-4" />All projects</span>;
  }
  const names = projects.filter((project) => member.project_ids?.includes(project.id)).map((project) => project.name);
  if (!names.length) {
    return <span className="inline-flex h-6 items-center gap-1.5 rounded-control bg-warning/14 px-2 text-[12.5px] text-warning"><TriangleAlert className="size-3.5" />No projects</span>;
  }
  // Phones: plain comma-separated names in the row's facts line.
  const chip = "inline-flex h-6 max-w-full items-center truncate rounded-control bg-surface-box px-2 text-[12.5px] max-sm:h-auto max-sm:bg-transparent max-sm:px-0 max-sm:text-muted-foreground max-sm:not-last:after:content-[',']";
  return (
    <span className="flex min-w-0 flex-wrap gap-1.5">
      {names.slice(0, 3).map((name) => <span key={name} className={chip}>{name}</span>)}
      {names.length > 3 && <span className={cn(chip, "text-muted-foreground")} title={names.slice(3).join(", ")}>+{names.length - 3}</span>}
    </span>
  );
}

function MemberRow({ member, projects, me }: { member: Member; projects: ProjectOption[]; me: boolean }) {
  const [dialog, setDialog] = useState<"" | "projects" | "password">("");
  const [state, setState] = useState<FormState>({});
  const role = member.role;
  // The role select saves as soon as it changes; removing has only the confirm prompt to check.
  const access = useZodForm(accessSchema, { role: role || "viewer", project_ids: member.project_ids ?? [] });
  const removal = useForm();
  const busy = access.formState.isSubmitting || removal.formState.isSubmitting;
  const saveAccess = access.handleSubmit(async (values) => setState(await saveMemberAccess(member.id, values)));
  const changeRole = (next: Role) => {
    // Send the member's current projects: another dialog may have changed them since this row was drawn.
    access.setValue("role", next);
    access.setValue("project_ids", member.project_ids ?? []);
    void saveAccess();
  };
  const remove = removal.handleSubmit(async () => {
    if (window.confirm("Remove " + member.traits.email + "? They can no longer sign in.")) setState(await removeMember(member.id));
  });

  return (
    // Phones (mockup 25): avatar, email and ⋮ on one line; role and projects in a facts line under the email.
    <li className="col-span-full grid grid-cols-subgrid items-center border-t border-foreground/7 px-4 py-3 max-sm:flex max-sm:flex-wrap max-sm:gap-x-2">
      <div className="flex min-w-0 items-center gap-3 max-sm:flex-1">
        <Avatar email={member.traits.email} />
        <div className="min-w-0">
          <b className="block truncate text-[13.5px] font-medium">
            {member.traits.email}{me && <Badge variant="secondary" className="ml-1.5 align-[1px]">You</Badge>}
          </b>
          <small className="block text-xs text-muted-foreground">{role ? added(member.created_at) : "Access revoked"}</small>
        </div>
      </div>
      {/* The facts line on phones; on wider screens its two cells sit in the Role and Projects columns. */}
      <div className="contents max-sm:order-1 max-sm:mt-1.5 max-sm:flex max-sm:w-full max-sm:flex-wrap max-sm:items-center max-sm:gap-x-2 max-sm:gap-y-1 max-sm:pl-[46px]">
        <div className="max-sm:flex max-sm:items-center max-sm:gap-2 max-sm:after:text-muted-foreground max-sm:after:content-['·']">
          {me || !role
            ? <span className="inline-flex items-center gap-2 text-[13px] font-medium">{role && <span className={cn("size-[7px] rounded-full", ROLES[role].dot)} />}{role ? roleLabels[role] : "—"}</span>
            : <Select aria-label="Role" value={role} disabled={busy} onValueChange={(value) => changeRole(value as Role)}
                options={roleOptions} contentClassName="w-[330px] [&_[data-state=checked]]:bg-tonal" className="h-[30px] px-3 text-[13px] max-sm:h-7 max-sm:px-2.5 max-sm:text-[12.5px]"
                icon={<span className={cn("size-[7px] shrink-0 rounded-full", ROLES[role].dot)} />} />}
        </div>
        <ProjectChips member={member} projects={projects} />
      </div>
      <div className="flex justify-end">
        {!me && (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Member actions" disabled={busy}><Ellipsis className="text-muted-foreground" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="min-w-50">
              {role && role !== "owner" && <DropdownMenuItem onSelect={() => setDialog("projects")}><FolderOpen />Change projects</DropdownMenuItem>}
              <DropdownMenuItem onSelect={() => setDialog("password")}><KeyRound />Set new password</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => void remove()}><UserMinus />Remove member</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {state.error && <div className="col-span-full pt-2.5 max-sm:order-2 max-sm:w-full"><Feedback state={state} /></div>}
      {dialog === "projects" && <ProjectsDialog member={member} projects={projects} open onOpenChange={(open) => setDialog(open ? "projects" : "")} />}
      {dialog === "password" && <PasswordDialog member={member} open onOpenChange={(open) => setDialog(open ? "password" : "")} />}
    </li>
  );
}

export function MembersPanel({ members, projects, currentId }: { members: Member[]; projects: ProjectOption[]; currentId: string }) {
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const needle = query.trim().toLowerCase();
  const shown = members.filter((member) => member.traits.email.toLowerCase().includes(needle));
  return (
    // Phones: the header keeps title and the round Add member button on one line.
    <Section className="max-sm:[&>:first-child]:flex-nowrap">
      <SectionHeader title="Members" description="People who can sign in to WebRerun, their role and their projects.">
        <Button type="button" size="sm" className="max-sm:size-9 max-sm:p-0!" onClick={() => setAdding(true)}>
          <UserPlus data-icon="inline-start" /><span className="max-sm:sr-only">Add member</span>
        </Button>
      </SectionHeader>
      <div className="flex items-center gap-2.5 px-4 pb-3">
        <IconInput icon={<Search />} type="search" className="h-8 w-64 max-sm:w-full" placeholder="Search by email" aria-label="Search by email"
          value={query} onChange={(event) => setQuery(event.target.value)} />
        <span className="ml-auto text-[12.5px] text-muted-foreground max-sm:hidden">{members.length === 1 ? "1 member" : members.length + " members"}</span>
      </div>
      <div className="overflow-x-auto">
        <div className="grid min-w-[680px] grid-cols-[minmax(0,1fr)_140px_minmax(0,220px)_36px] gap-x-4 text-sm max-sm:block max-sm:min-w-0">
          <div className="col-span-full grid grid-cols-subgrid border-t border-foreground/7 bg-surface-box/40 px-4 py-2.5 text-xs font-medium text-muted-foreground max-sm:hidden">
            <span>Member</span><span>Role</span><span>Projects</span><span />
          </div>
          <ul className="col-span-full grid grid-cols-subgrid max-sm:block">
            {shown.map((member) => <MemberRow key={member.id} member={member} projects={projects} me={member.id === currentId} />)}
          </ul>
          {!shown.length && <p className="col-span-full border-t border-foreground/7 px-4 py-4 text-muted-foreground">No members match “{query.trim()}”.</p>}
        </div>
      </div>
      <AddMemberDialog projects={projects} open={adding} onOpenChange={setAdding} />
    </Section>
  );
}

// ---------- Data deletion ----------

/** `zone`: drawn as a Danger zone row (the Projects page, for admins) instead of its own card. */
export function UserDeleteForm({ projects, zone }: { projects: ProjectOption[]; zone?: boolean }) {
  const id = useId();
  const [state, setState] = useState<FormState>({});
  const form = useZodForm(userDeleteSchema, { project: projects[0]?.id ?? "", identity_type: "user_id", identifier: "" });
  const { errors, isSubmitting: pending } = form.formState;
  const byEmail = form.watch("identity_type") === "email";
  const submit = form.handleSubmit(async (values) => {
    if (!window.confirm("Delete this user’s ended recordings from the selected project?")) return;
    setState(await deleteUser(values));
  });
  const fields = <>
    <div>
      <label htmlFor={id + "-project"} className={fieldLabel}>Project</label>
      <Controller control={form.control} name="project" render={({ field }) => (
        <Select id={id + "-project"} value={field.value} onValueChange={field.onChange} className="w-fit max-w-full" contentClassName="w-[280px]"
          options={projects.map((project) => ({
            value: project.id,
            label: <span className="truncate">{project.name}</span>,
          }))} />
      )} />
      <FieldMessage id={id + "-project"} error={errors.project} />
    </div>
    <div>
      <span className={fieldLabel}>Match by</span>
      <div className="flex flex-wrap items-center gap-2.5">
        <Controller control={form.control} name="identity_type" render={({ field }) => (
          <Segmented name={id + "-identity-type"} label="Match by" value={field.value} onValueChange={field.onChange}
            options={[{ value: "user_id", label: "User ID" }, { value: "email", label: "Email" }]} />
        )} />
        <IconInput icon={byEmail ? <AtSign /> : <User />} aria-label="User ID or email"
          placeholder={byEmail ? "jane@example.com" : "user-123"} className="min-w-56 flex-1" inputClassName="font-mono text-[13px]"
          {...invalid(id + "-identifier", errors.identifier)} {...form.register("identifier")} />
      </div>
      <FieldMessage id={id + "-identifier"} error={errors.identifier} />
    </div>
    {state.message && (
      <div role="status" className="flex flex-wrap items-center gap-2 rounded-control bg-surface-box px-3.5 py-2.5 text-[13px]">
        <CircleCheck className="size-[18px] shrink-0 text-success" />{state.message}
        {Boolean(state.skipped?.length) && <>
          <span className="text-muted-foreground">{state.skipped?.length === 1 ? "1 live session skipped:" : state.skipped?.length + " live sessions skipped:"}</span>
          {state.skipped?.map((sid, index) => <span key={sid + index} className="font-mono text-[12.5px] break-all">{sid}</span>)}
        </>}
      </div>
    )}
  </>;
  const button = (
    <Button type="submit" variant="destructive" size="sm" className={SOLID_DESTRUCTIVE} disabled={pending}>
      <Trash2 data-icon="inline-start" />{pending ? "Deleting…" : "Delete user recordings"}
    </Button>
  );
  const help = <>For privacy requests. Matches the ID or email passed to <code>identify()</code>. This can’t be undone.</>;

  if (zone) return (
    <SettingRow title="Delete a user’s recordings" description={<>{help} Only ended sessions are deleted; live sessions are skipped.</>}>
      {projects.length ? (
        <form onSubmit={submit} noValidate className="grid gap-3">
          {fields}
          <div className="flex flex-wrap items-center justify-end gap-2.5 text-[13px]"><FooterStatus state={{ error: state.error }} />{button}</div>
        </form>
      ) : <p className="text-sm text-muted-foreground">No projects available.</p>}
    </SettingRow>
  );
  return (
    <Section>
      <SectionHeader title="Delete a user’s recordings" description="Only ended sessions are deleted. Live sessions are listed separately."
        tile={<IconTile className={cn(smallTile, "bg-destructive/10 text-destructive shadow-none ring-0")}><UserX /></IconTile>} />
      {projects.length ? (
        <form onSubmit={submit} noValidate>
          <Row title="Find the user" description={help}>
            {fields}
          </Row>
          <SectionFooter actions={button}>
            <FooterStatus state={{ error: state.error }}><TriangleAlert />Deleted recordings can’t be restored.</FooterStatus>
          </SectionFooter>
        </form>
      ) : <p className="border-t border-foreground/7 px-6 py-5 text-sm text-muted-foreground">No projects available.</p>}
    </Section>
  );
}
