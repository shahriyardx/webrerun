import { useActionState, useId, useRef, useState } from "react";
import {
  AtSign, Check, ChevronDown, CircleCheck, Crown, Eye, EyeOff, Infinity as AllProjects, KeyRound, Lock, Mail, Minus, Plus, Search,
  ShieldUser, Trash2, TriangleAlert, User, UserMinus, UserPlus, UserX,
} from "lucide-react";
import { cn } from "cn";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { IconTile, type TileTone } from "@/components/ui/icon-tile";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select } from "@/components/ui/select";
import { roleLabels, type Member, type Project, type Role, type Settings } from "@/lib/models";
import { addMember, deleteUser, removeMember, resetPassword, saveMemberAccess, saveSettings, type FormState } from "./actions";
import { settingFields } from "./form-data";
import {
  Feedback, FooterStatus, IconInput, Row, Section, SectionFooter, SectionHeader, Segmented,
  fieldLabel, fieldSurface, hint, noSpinner, smallTile,
} from "./parts";

type ProjectOption = Pick<Project, "id" | "name">;

const SOLID_DESTRUCTIVE =
  "bg-destructive bg-linear-to-b from-white/14 to-black/5 text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.2),0_1px_2px_rgb(0_0_0/0.15)] hover:bg-destructive/90 hover:text-white dark:bg-destructive dark:text-[oklch(0.145_0_0)] dark:hover:bg-destructive/90";

// ---------- Recording settings ----------

const field = Object.fromEntries(settingFields.map((setting) => [setting.name, setting])) as {
  [K in (typeof settingFields)[number]["name"]]: Extract<(typeof settingFields)[number], { name: K }>;
};

function Stepper({ setting, value }: { setting: (typeof settingFields)[number]; value: number }) {
  const input = useRef<HTMLInputElement>(null);
  const { name, label, min, max, unit } = setting;
  const step = (up: boolean) => {
    if (!input.current) return;
    if (up) input.current.stepUp();
    else input.current.stepDown();
  };
  const button = "grid h-full w-[38px] place-items-center rounded-full text-muted-foreground transition-colors hover:text-primary [&_svg]:size-[18px]";
  return (
    <div className={cn("inline-flex h-10 w-fit items-center rounded-full", fieldSurface)}>
      <button type="button" className={button} aria-label={"Decrease " + label.toLowerCase()} onClick={() => step(false)}><Minus /></button>
      <input ref={input} name={name} type="number" min={min} max={max} required defaultValue={value} aria-label={label + " (" + unit + ")"}
        className={cn("w-14 bg-transparent text-center font-mono text-sm font-medium tabular-nums outline-none", noSpinner)} />
      <span className="pr-1 text-[13px] text-muted-foreground">{unit === "minutes" ? "min" : unit}</span>
      <button type="button" className={button} aria-label={"Increase " + label.toLowerCase()} onClick={() => step(true)}><Plus /></button>
    </div>
  );
}

const range = ({ min, max, unit }: (typeof settingFields)[number]) => min.toLocaleString("en") + " to " + max.toLocaleString("en") + " " + unit;

export function SettingsForm({ settings }: { settings: Settings }) {
  const [state, action, pending] = useActionState(saveSettings, {});
  const single = (setting: (typeof settingFields)[number]) => (
    <div className="flex flex-wrap items-center gap-3.5">
      <Stepper setting={setting} value={settings[setting.name]} />
      <span className={hint}>{range(setting)}</span>
    </div>
  );
  return (
    <Section>
      <SectionHeader title="Recording settings" description="These limits apply to all projects." />
      <form action={action}>
        <Row title="Retention" description="Ended sessions older than this are deleted automatically.">{single(field.retention_days)}</Row>
        <Row title="Idle timeout" description="A session ends after this long without activity.">{single(field.idle_minutes)}</Row>
        <Row title="Recording parts" description="Long sessions are uploaded in parts. A part closes at whichever limit comes first.">
          <div className="grid max-w-[520px] gap-3.5 sm:grid-cols-2">
            {[field.part_minutes, field.part_mb].map((setting) => (
              <div key={setting.name}>
                <span className={fieldLabel}>{setting.label}</span>
                <Stepper setting={setting} value={settings[setting.name]} />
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

// ---------- Members ----------

const ROLES: Record<Role, { tone: TileTone; dot: string; icon: React.ReactNode; description: string }> = {
  owner: { tone: "violet", dot: "bg-violet-500", icon: <Crown className="text-white" />, description: "Everything, including members and workspace settings. Sees all projects." },
  admin: { tone: "primary", dot: "bg-primary", icon: <ShieldUser className="text-white" />, description: "Recording settings, source maps and data deletion for assigned projects." },
  viewer: { tone: "teal", dot: "bg-teal-500", icon: <Eye className="text-white" />, description: "Watches sessions and errors in assigned projects." },
};

const roleOptions = (Object.keys(roleLabels) as Role[]).map((role) => ({
  value: role, label: roleLabels[role], description: ROLES[role].description,
  icon: <IconTile tone={ROLES[role].tone}>{ROLES[role].icon}</IconTile>,
}));

function RoleSelect({ id, role, onChange, small }: { id?: string; role: Role | ""; onChange: (role: Role) => void; small?: boolean }) {
  return (
    <Select id={id} name="role" aria-label={id ? undefined : "Role"} value={role} onValueChange={(value) => onChange(value as Role)} placeholder="Select a role"
      options={roleOptions} contentClassName="w-[330px] [&_[data-state=checked]]:bg-tonal"
      icon={role ? <span className={cn("size-2 shrink-0 rounded-full", ROLES[role].dot)} /> : undefined}
      className={small ? "h-8 px-3.5 text-[13.5px]" : "w-fit"} />
  );
}

function ProjectAccess({ projects, value, onChange }: { projects: ProjectOption[]; value: string[]; onChange: (ids: string[]) => void }) {
  const chosen = projects.filter((project) => value.includes(project.id));
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="max-w-full">
          <span className="truncate">{chosen.length === 0 ? "No projects" : chosen.length === 1 ? chosen[0].name : chosen.length + " projects"}</span>
          <ChevronDown data-icon="inline-end" className="transition-transform group-aria-expanded/button:rotate-180" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="grid w-[280px] gap-0.5 p-1.5">
        <h3 className="px-2.5 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">Assigned projects</h3>
        {projects.map((project) => (
          <label key={project.id} className="flex h-[38px] cursor-pointer items-center gap-2.5 rounded-[10px] px-2.5 text-sm font-medium hover:bg-accent dark:hover:bg-[oklch(0.29_0_0)]">
            <Checkbox checked={value.includes(project.id)}
              onCheckedChange={(checked) => onChange(checked ? [...value, project.id] : value.filter((id) => id !== project.id))} />
            <span className="truncate">{project.name}</span>
          </label>
        ))}
        {!projects.length && <p className="px-2.5 py-2 text-sm text-muted-foreground">No projects available.</p>}
      </PopoverContent>
    </Popover>
  );
}

const AVATAR_COLORS = ["#6366f1", "#ec4899", "#14b8a6", "#f59e0b", "#8b5cf6", "#0ea5e9", "#10b981", "#ef4444"];

function Avatar({ email }: { email: string }) {
  const color = AVATAR_COLORS[[...email].reduce((sum, char) => sum + char.charCodeAt(0), 0) % AVATAR_COLORS.length];
  return (
    <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full text-xs font-semibold text-white" style={{ background: color }}>
      {email.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase()}
    </span>
  );
}

const sameIds = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join();

function MemberRow({ member, projects, me }: { member: Member; projects: ProjectOption[]; me: boolean }) {
  const formId = useId();
  const [role, setRole] = useState<Role | "">(member.role);
  const [ids, setIds] = useState(member.project_ids ?? []);
  const [state, action, pending] = useActionState(saveMemberAccess.bind(null, member.id), {});
  const [removed, remove, removing] = useActionState(async () => removeMember(member.id), {});
  const dirty = role !== member.role || (role !== "owner" && !sameIds(ids, member.project_ids ?? []));
  const cell = "flex min-w-0 items-center px-3.5 py-3";

  return (
    <li className="col-span-full grid grid-cols-subgrid items-center border-b border-foreground/6 transition-colors last:border-b-0 hover:bg-surface-box">
      <div className={cn(cell, "gap-3 pl-6")}>
        <Avatar email={member.traits.email} />
        <div className="min-w-0">
          <b className="block truncate font-semibold">
            {member.traits.email}{me && <Badge variant="secondary" className="ml-1.5 align-[1px]">You</Badge>}
          </b>
          {!member.role && <small className="text-[12.5px] text-muted-foreground">Access revoked</small>}
        </div>
      </div>
      <form id={formId} action={action} className="contents">
        <div className={cell}><RoleSelect role={role} onChange={setRole} small /></div>
        <div className={cell}>
          {role === "owner"
            ? <span className="inline-flex items-center gap-1.5 text-muted-foreground"><AllProjects className="size-[17px]" />All projects</span>
            : <ProjectAccess projects={projects} value={ids} onChange={setIds} />}
          {role !== "owner" && ids.map((id) => <input key={id} type="hidden" name="project_ids" value={id} />)}
        </div>
      </form>
      <div className={cn(cell, "justify-end gap-1.5 pr-5")}>
        {dirty && <Button type="submit" form={formId} size="sm" disabled={pending}><Check data-icon="inline-start" />{pending ? "Saving…" : "Save access"}</Button>}
        {!me && <ResetPassword member={member} />}
        <form action={remove} onSubmit={(event) => {
          if (!window.confirm("Remove this member?")) event.preventDefault();
        }}>
          <Button type="submit" variant="outline" size="icon-sm" aria-label="Remove member" title="Remove member" disabled={removing}>
            <UserMinus className="text-muted-foreground transition-colors group-hover/button:text-destructive" />
          </Button>
        </form>
      </div>
      {(state.error || removed.error) && <div className="col-span-full px-6 pb-3"><Feedback state={state.error ? state : removed} /></div>}
    </li>
  );
}

/** Mockup 18, frame D: the owner sets a new password for a member. */
function ResetPassword({ member }: { member: Member }) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const [state, action, pending] = useActionState(resetPassword.bind(null, member.id), {});
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="icon-sm" aria-label="Reset password" title="Reset password">
          <KeyRound className="text-muted-foreground transition-colors group-hover/button:text-primary group-aria-expanded/button:text-primary" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[320px] overflow-hidden">
        <form action={action}>
          <div className="grid gap-3 p-4">
            <div>
              <h3 className="text-sm font-semibold">Reset password</h3>
              <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                For {member.traits.email}. They are signed out everywhere, and their passkeys are removed too. Share the new password with them yourself.
              </p>
            </div>
            <div>
              <label htmlFor={id} className={fieldLabel}>New password</label>
              <IconInput id={id} icon={<Lock />} name="password" type={shown ? "text" : "password"} required minLength={8} maxLength={72}
                autoComplete="new-password" placeholder="8 to 72 characters">
                <Button type="button" variant="ghost" size="icon-sm" className="-mr-2.5" aria-label={shown ? "Hide password" : "Show password"}
                  onClick={() => setShown(!shown)}>{shown ? <EyeOff /> : <Eye />}</Button>
              </IconInput>
            </div>
          </div>
          <div className="flex items-center gap-2 border-t border-foreground/7 bg-surface-box py-2.5 pr-3 pl-4 text-[12.5px]">
            <FooterStatus state={state} />
            <div className="ml-auto flex gap-2">
              <PopoverClose asChild><Button type="button" variant="ghost" size="sm">{state.message ? "Close" : "Cancel"}</Button></PopoverClose>
              <Button type="submit" size="sm" disabled={pending}>{pending ? "Saving…" : "Save password"}</Button>
            </div>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

export function MembersPanel({ members, projects, currentId }: { members: Member[]; projects: ProjectOption[]; currentId: string }) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const shown = members.filter((member) => member.traits.email.toLowerCase().includes(needle));
  return (
    <Section>
      <SectionHeader title="Members" description="Manage roles and which projects members can access.">
        {members.length > 1 && <IconInput icon={<Search />} type="search" className="h-9 w-60" placeholder="Find by email" aria-label="Find by email"
          value={query} onChange={(event) => setQuery(event.target.value)} />}
        <Button asChild size="sm"><a href="#add-member"><UserPlus data-icon="inline-start" />Add member</a></Button>
      </SectionHeader>
      <div className="overflow-x-auto">
        <div className="grid min-w-[720px] grid-cols-[minmax(14rem,1.5fr)_auto_minmax(11rem,1fr)_auto] text-sm">
          <div className="col-span-full grid grid-cols-subgrid border-b border-foreground/9 text-[12.5px] font-medium whitespace-nowrap text-muted-foreground">
            <div className="py-3 pr-3.5 pl-6">Member</div><div className="px-3.5 py-3">Role</div>
            <div className="px-3.5 py-3">Project access</div><div className="py-3 pr-5 pl-3.5 text-right">Actions</div>
          </div>
          <ul className="col-span-full grid grid-cols-subgrid">
            {shown.map((member) => (
              <MemberRow key={member.id + JSON.stringify([member.role, member.project_ids])} member={member} projects={projects} me={member.id === currentId} />
            ))}
          </ul>
          {!shown.length && <p className="col-span-full px-6 py-4 text-muted-foreground">No members match “{query.trim()}”.</p>}
        </div>
      </div>
    </Section>
  );
}

export function AddMemberForm({ projects }: { projects: ProjectOption[] }) {
  const id = useId();
  const [role, setRole] = useState<Role>("viewer");
  const [showPassword, setShowPassword] = useState(false);
  const [state, action, pending] = useActionState(async (previous: FormState, form: FormData) => {
    const next = await addMember(previous, form);
    if (!next.error) setRole("viewer");
    return next;
  }, {});
  return (
    <Section id="add-member" className="scroll-mt-20">
      <SectionHeader tile={<IconTile tone="emerald" className={smallTile}><UserPlus /></IconTile>} title="Add member" description="Create a sign-in for a teammate." />
      <form action={action}>
        <Row title="Account" description="WebRerun doesn’t send invitation emails. Share the initial password with your teammate yourself; they can change it from Account.">
          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label htmlFor={id + "-email"} className={fieldLabel}>Member email</label>
              <IconInput id={id + "-email"} icon={<Mail />} name="email" type="email" required autoComplete="off" placeholder="name@example.com" />
            </div>
            <div>
              <label htmlFor={id + "-password"} className={fieldLabel}>Initial password</label>
              <IconInput id={id + "-password"} icon={<Lock />} name="password" type={showPassword ? "text" : "password"} required minLength={8}
                autoComplete="new-password" placeholder="At least 8 characters">
                <Button type="button" variant="ghost" size="icon-sm" className="-mr-2.5" aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff /> : <Eye />}</Button>
              </IconInput>
            </div>
          </div>
        </Row>
        <Row title="Access" description="Owners see every project. Admins and viewers only see the projects you pick.">
          <div>
            <label htmlFor={id + "-role"} className={fieldLabel}>Role</label>
            <RoleSelect id={id + "-role"} role={role} onChange={setRole} />
          </div>
          <div>
            <span className={fieldLabel}>Assigned projects</span>
            {role === "owner" ? <p className="text-sm text-muted-foreground">Owners can access all projects.</p>
              : projects.length ? (
                <div className="flex flex-wrap gap-2">
                  {projects.map((project) => (
                    <label key={project.id} className="flex h-10 cursor-pointer items-center gap-2.5 rounded-full bg-(--quiet-bg) pr-3.5 pl-3 text-sm font-medium shadow-(--quiet-ring) transition has-data-[state=checked]:bg-[color-mix(in_srgb,var(--primary)_8%,var(--surface-1))] has-data-[state=checked]:shadow-[0_0_0_1px_color-mix(in_srgb,var(--primary)_40%,transparent)]">
                      <Checkbox name="project_ids" value={project.id} />{project.name}
                    </label>
                  ))}
                </div>
              ) : <p className="text-sm text-muted-foreground">No projects available.</p>}
          </div>
        </Row>
        <SectionFooter actions={<Button type="submit" size="sm" disabled={pending}><UserPlus data-icon="inline-start" />{pending ? "Adding…" : "Add member"}</Button>}>
          <FooterStatus state={state}><KeyRound />They’ll sign in with this email and password.</FooterStatus>
        </SectionFooter>
      </form>
    </Section>
  );
}

// ---------- Data deletion ----------

export function UserDeleteForm({ projects }: { projects: ProjectOption[] }) {
  const id = useId();
  const [byEmail, setByEmail] = useState(false);
  const [state, action, pending] = useActionState(deleteUser, {});
  return (
    <Section>
      <SectionHeader title="Delete a user’s recordings" description="Only ended sessions are deleted. Live sessions are listed separately."
        tile={<IconTile className={cn(smallTile, "bg-destructive/10 text-destructive shadow-none ring-0")}><UserX /></IconTile>} />
      {projects.length ? (
        <form action={action} onSubmit={(event) => {
          if (!window.confirm("Delete this user’s ended recordings from the selected project?")) event.preventDefault();
        }}>
          <Row title="Find the user" description={<>For privacy requests. Matches the ID or email passed to <code>identify()</code>. This can’t be undone.</>}>
            <div>
              <label htmlFor={id + "-project"} className={fieldLabel}>Project</label>
              <Select id={id + "-project"} name="project" defaultValue={projects[0].id} className="w-fit max-w-full" contentClassName="w-[280px]"
                options={projects.map((project) => ({
                  value: project.id,
                  label: <span className="truncate">{project.name}</span>,
                }))} />
            </div>
            <div>
              <span className={fieldLabel}>Match by</span>
              <div className="flex flex-wrap items-center gap-2.5">
                <Segmented name="identity_type" label="Match by" defaultValue="user_id" onValueChange={(value) => setByEmail(value === "email")}
                  options={[{ value: "user_id", label: "User ID" }, { value: "email", label: "Email" }]} />
                <IconInput icon={byEmail ? <AtSign /> : <User />} name="identifier" required maxLength={512} aria-label="User ID or email"
                  placeholder={byEmail ? "jane@example.com" : "user-123"} className="min-w-56 flex-1" inputClassName="font-mono text-[13px]" />
              </div>
            </div>
            {state.message && (
              <div role="status" className="flex flex-wrap items-center gap-2 rounded-xl bg-surface-box px-3.5 py-2.5 text-[13px]">
                <CircleCheck className="size-[18px] shrink-0 text-success" />{state.message}
                {Boolean(state.skipped?.length) && <>
                  <span className="text-muted-foreground">{state.skipped?.length === 1 ? "1 live session skipped:" : state.skipped?.length + " live sessions skipped:"}</span>
                  {state.skipped?.map((sid, index) => <span key={sid + index} className="font-mono text-[12.5px] break-all">{sid}</span>)}
                </>}
              </div>
            )}
          </Row>
          <SectionFooter actions={
            <Button type="submit" variant="destructive" size="sm" className={SOLID_DESTRUCTIVE} disabled={pending}>
              <Trash2 data-icon="inline-start" />{pending ? "Deleting…" : "Delete user recordings"}
            </Button>
          }>
            <FooterStatus state={{ error: state.error }}><TriangleAlert />Deleted recordings can’t be restored.</FooterStatus>
          </SectionFooter>
        </form>
      ) : <p className="border-t border-foreground/7 px-6 py-5 text-sm text-muted-foreground">No projects available.</p>}
    </Section>
  );
}
