"use client";

import "./workspace.css";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { CountUp } from "@/components/ui/progress";
import { api, qs, type Page, type Row } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { today, type WorkItem } from "@/lib/plan";

/* The Home "Workspace": today's tasks, completion rings, who is delivering, planned against done per week, and the conversation on a task.
 * Every panel is filled from the project's own plan, team and comments. Nothing here writes except sending a comment. */

type Person = { id: string; name: string; role?: string | null; color: string };
type Member = { id: string; full_name: string; designation?: string | null };
type Cmt = { id: string; body: string; author_email: string | null; created_at: string };

const COLORS = ["#f4b860", "#7cb7a8", "#8f8cf0", "#f2c25a", "#a5b8c9", "#9fd3c7", "#c9b29a", "#b99ad8", "#e0a96d"];
const colorOf = (s: string) => COLORS[[...s].reduce((n, c) => n + c.charCodeAt(0), 0) % COLORS.length];
const person = (id: string, name: string, role?: string | null): Person => ({ id, name, role, color: colorOf(name) });
const initials = (n: string) => n.split(/\s+/).filter(Boolean).map((p) => p[0]).join("").slice(0, 2).toUpperCase() || "?";
const nameFromEmail = (e: string | null) => (e ?? "Someone").split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

function Avatar({ p, size = 36 }: { p: Person; size?: number }) {
  return <span className="tk-avatar" title={p.name} style={{ width: size, height: size, background: p.color, fontSize: Math.max(11, size * 0.33) }}>{initials(p.name)}</span>;
}
function AvatarStack({ people, size = 36, max = 3 }: { people: Person[]; size?: number; max?: number }) {
  const extra = people.length - max;
  return (
    <div className="tk-stack" role="group" aria-label={`${people.length} ${people.length === 1 ? "person" : "people"}`}>
      {people.slice(0, max).map((p) => <Avatar key={p.id} p={p} size={size} />)}
      {extra > 0 && <span className="tk-avatar tk-avatar--more" style={{ width: size, height: size }}>+{extra}</span>}
    </div>
  );
}

type Card = { w: WorkItem; label: string; done: number; total: number; assignees: Person[] };

/* ------------------------------------------------------------------------------------------------ panels */
function TodayTasks({ cards, selected, onPick, seeAllHref, scope, onScope, otherCount }: { cards: Card[]; selected: string | null; onPick: (id: string) => void; seeAllHref: string; scope: "mine" | "project"; onScope: (s: "mine" | "project") => void; otherCount: number }) {
  const palette = ["blue", "lavender", "peach"];
  return (
    <div className="tk-card tk-card--white">
      <div className="tk-card-head"><h3>{scope === "mine" ? "Your tasks today" : "Project tasks today"}</h3>
        <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
          <span role="group" aria-label="Whose tasks" style={{ display: "inline-flex", borderRadius: 999, background: "rgba(35,28,79,.08)", padding: 2 }}>
            {(["mine", "project"] as const).map((s) => <button key={s} type="button" aria-pressed={scope === s} onClick={() => onScope(s)} style={{ border: 0, cursor: "pointer", borderRadius: 999, padding: "4px 12px", fontSize: 12, fontWeight: 600, background: scope === s ? "#231c4f" : "transparent", color: scope === s ? "#fff" : "inherit" }}>{s === "mine" ? "Mine" : "Project"}</button>)}
          </span>
          <Link className="tk-see-all" href={seeAllHref}>See All</Link></span></div>
      {cards.length === 0 ? <p className="tk-empty">{scope === "mine" ? `Nothing assigned to you is due today.${otherCount ? ` ${otherCount} other task${otherCount === 1 ? " is" : "s are"} due on the project: switch to Project to see them.` : ""}` : "Nothing is due today. Open the plan to see what is coming up."}</p> : (
        <div className="tk-tasks">
          {cards.map((c, i) => {
            const pct = c.total ? Math.min(100, Math.round((c.done / c.total) * 100)) : 0;
            return (
              <button key={c.w.id} type="button" aria-pressed={selected === c.w.id} onClick={() => onPick(c.w.id)}
                className={`tk-task tk-task--${palette[i % 3]}${c.w.is_closed ? " is-done" : ""}`} style={selected === c.w.id ? { outline: "2.5px solid var(--tk-navy)", outlineOffset: 3 } : undefined}>
                <span className="tk-pill">{c.label}</span>
                <h4>{c.w.title}</h4>
                <AvatarStack people={c.assignees} size={36} />
                <div className="tk-progress"><div className="tk-bar"><span style={{ width: `${pct}%` }} /></div><b>{c.done}/{c.total}</b></div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

const RADII = [160, 118, 76];
const STARTS = [-90, 150, -110];
function Completed({ stats, total }: { stats: { label: string; value: number; color: string }[]; total: number }) {
  const [mounted, setMounted] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => { const t = setTimeout(() => setMounted(true), 60); return () => clearTimeout(t); }, []);
  const c = 180;
  return (
    <div className="tk-completed">
      <div className="tk-completed-head"><h3>Project Completed</h3><span>Total tasks {total}</span></div>
      <div className="tk-completed-body">
        <div className="tk-legend">
          {stats.map((s, i) => (
            <div key={s.label} className={`tk-legend-item${hover !== null && hover !== i ? " is-dim" : ""}`} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <div className="tk-legend-label"><i style={{ background: s.color }} />{s.label}</div>
              <div className="tk-legend-value"><CountUp value={s.value} suffix="%" /></div>
            </div>
          ))}
        </div>
        <svg className="tk-donut" viewBox="0 0 360 360" role="img" aria-label={stats.map((s) => `${s.label} ${s.value}%`).join(", ")}>
          {stats.slice(0, 3).map((s, i) => {
            const r = RADII[i], circ = 2 * Math.PI * r, len = mounted ? (circ * s.value) / 100 : 0, active = hover === null || hover === i;
            return (
              <g key={s.label}>
                <circle className="tk-track" cx={c} cy={c} r={r} strokeWidth={16} />
                <circle cx={c} cy={c} r={r} stroke={s.color} strokeWidth={hover === i ? 24 : 18} strokeDasharray={`${len} ${circ}`} transform={`rotate(${STARTS[i]} ${c} ${c})`} style={{ opacity: active ? 1 : 0.2, cursor: "pointer" }} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} />
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

function Rank({ entries, seeAllHref }: { entries: { p: Person; points: number }[]; seeAllHref: string }) {
  return (
    <div className="tk-card">
      <div className="tk-card-head"><h3>Rank Performance</h3><Link className="tk-see-all" href={seeAllHref}>See All</Link></div>
      {entries.length === 0 ? <p className="tk-empty">No task has been completed yet. Mark tasks done in the Plan and the ranking appears here.</p> : entries.map(({ p, points }) => (
        <div className="tk-rank-item" key={p.id}>
          <Avatar p={p} size={58} />
          <div className="tk-rank-who"><b>{p.name}</b>{p.role && <small>{p.role}</small>}</div>
          <span className="tk-rank-pts">{points} {points === 1 ? "Task" : "Tasks"}</span>
        </div>
      ))}
    </div>
  );
}

type Week = { label: string; planned: number; done: number };
function Tracker({ weeks, seeAllHref }: { weeks: Week[]; seeAllHref: string }) {
  const [mounted, setMounted] = useState(false);
  const [showP, setShowP] = useState(true);
  const [showD, setShowD] = useState(true);
  useEffect(() => { setMounted(false); const t = setTimeout(() => setMounted(true), 60); return () => clearTimeout(t); }, [weeks]);
  const top = Math.max(1, ...weeks.flatMap((w) => [w.planned, w.done]));
  const bar = (n: number, kind: "focus" | "break", visible: boolean, label: string) => (
    <div className="tk-col" title={`${label}: ${n}`}>
      <div className="tk-hatch" style={{ height: "100%" }} />
      {n > 0 && <div className={`tk-fill tk-fill--${kind}${visible ? "" : " is-off"}`} style={{ height: mounted ? `${Math.max(14, (n / top) * 100)}%` : "0%" }} />}
    </div>
  );
  return (
    <div className="tk-card">
      <div className="tk-card-head"><h3>Tracker Detail</h3><Link className="tk-see-all" href={seeAllHref}>See All</Link></div>
      <div className="tk-tracker-legend">
        <button type="button" aria-pressed={showP} className={showP ? "" : "is-off"} onClick={() => setShowP((v) => !v)}><i style={{ background: "var(--tk-orange)" }} />Planned</button>
        <button type="button" aria-pressed={showD} className={showD ? "" : "is-off"} onClick={() => setShowD((v) => !v)}><i style={{ background: "var(--tk-break)" }} />Completed</button>
      </div>
      <div className="tk-chart" role="img" aria-label={weeks.map((w) => `${w.label}: ${w.planned} planned, ${w.done} completed`).join("; ")}>
        {weeks.map((w) => (
          <div className="tk-group" key={w.label}>
            <div className="tk-group-bars">{bar(w.planned, "focus", showP, "Planned")}{bar(w.done, "break", showD, "Completed")}</div>
            <small>{w.label}</small>
          </div>
        ))}
      </div>
    </div>
  );
}

function Chat({ title, messages, meEmail, canSend, onSend, disabled }: { title: string; messages: Cmt[]; meEmail: string; canSend: boolean; onSend: (t: string) => Promise<void>; disabled: boolean }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => { const t = text.trim(); if (!t || busy) return; setBusy(true); try { await onSend(t); setText(""); } finally { setBusy(false); } };
  return (
    <div className="tk-card tk-chat">
      <div className="tk-card-head"><h3>Chat</h3><span className="tk-who" title={title}>{title}</span></div>
      <div className="tk-msgs" aria-live="polite">
        {messages.length === 0 ? <p className="tk-empty" style={{ padding: "24px 0" }}>{disabled ? "Choose a task above to see its conversation." : "No messages on this task yet. Start the conversation below."}</p> : messages.map((m) => {
          const mine = m.author_email === meEmail;
          return (
            <div key={m.id} className={`tk-msg${mine ? " is-mine" : ""}`}>
              {!mine && <div className="tk-msg-from"><Avatar p={person(m.author_email ?? "x", nameFromEmail(m.author_email))} size={30} />{nameFromEmail(m.author_email)}</div>}
              {mine && <div className="tk-msg-from">{nameFromEmail(m.author_email)}</div>}
              <div className="tk-bubble">{m.body}</div>
              <span className="tk-time">{new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
            </div>
          );
        })}
      </div>
      {canSend && (
        <form className="tk-composer" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <input aria-label="Write a message" placeholder="Write a message…" value={text} disabled={disabled} onChange={(e) => setText(e.target.value)} />
          <button type="submit" disabled={disabled || busy}>Send</button>
        </form>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------ the guide: where the project stands and what to do next */
type Step = { key: string; title: string; text: string; done: boolean; href: string; cta: string };
function Guide({ steps, onHide }: { steps: Step[]; onHide: () => void }) {
  const done = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);
  const [open, setOpen] = useState<string | null>(null);
  const shown = steps.find((s) => s.key === open) ?? next ?? steps[steps.length - 1];
  return (
    <section className="tk-guide" aria-label="Project guide">
      <div className="tk-guide-top">
        <div>
          <h3>{next ? "Your next step" : "Everything is in place"}</h3>
          <p>{next ? `${done} of ${steps.length} steps done. Follow them in order and the project runs itself.` : "The team, plan, owners, dates and progress are all set up."}</p>
        </div>
        <div className="tk-guide-meter" role="progressbar" aria-label="Project set-up" aria-valuenow={Math.round((done / steps.length) * 100)} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${(done / steps.length) * 100}%` }} /></div>
        <button type="button" className="tk-guide-hide" onClick={onHide}>Hide guide</button>
      </div>
      <ol className="tk-steps">
        {steps.map((st, i) => (
          <li key={st.key} className={`tk-step${st.done ? " is-done" : ""}${st === next ? " is-next" : ""}${st === shown ? " is-open" : ""}`}>
            <button type="button" onClick={() => setOpen(st.key)} aria-current={st === next ? "step" : undefined}>
              <span className="tk-step-dot" aria-hidden="true">{st.done ? <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg> : i + 1}</span>
              <span className="tk-step-name">{st.title}</span>
            </button>
          </li>
        ))}
      </ol>
      <div className="tk-guide-body" key={shown.key}>
        <p><b>{shown.title}.</b> {shown.text}{shown.done ? " Done." : ""}</p>
        <Link href={shown.href} className="tk-btn-primary">{shown.done ? "Open" : shown.cta}<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg></Link>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------------------------------ the page */
const monday = (d: Date) => { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x; };

export default function Workspace() {
  const { me, can } = useAuth();
  const [projects, setProjects] = useState<Row[] | null>(null);
  const [pid, setPid] = useState("");
  const [scope, setScope] = useState<"mine" | "project">("mine"); // my own tasks by default; the whole project's on request
  const [items, setItems] = useState<WorkItem[] | null>(null);
  const [team, setTeam] = useState<Member[]>([]);
  const [pick, setPick] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Cmt[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  useEffect(() => { try { setHidden(JSON.parse(window.localStorage.getItem("wfx_ws_guide_hidden") ?? "[]")); } catch { /* optional */ } }, []);

  useEffect(() => {
    api<Page<Row>>("/projects?size=50").then((p) => {
      setProjects(p.items);
      let saved = ""; try { saved = window.localStorage.getItem("wfx_ws_project") ?? ""; } catch { /* optional */ }
      setPid(p.items.some((x) => String(x.id) === saved) ? saved : p.items[0] ? String(p.items[0].id) : "");
    }).catch((e) => { setProjects([]); setError(e instanceof Error ? e.message : "Could not load projects"); });
  }, []);
  useEffect(() => {
    if (!pid) return;
    let live = true;
    setItems(null); setPick(null); setMsgs([]);
    Promise.all([
      api<{ items: WorkItem[] }>(`/projects/${pid}/work-items${qs({ size: 500, as_of: today(), include_unassigned: true })}`),
      api<{ items: Member[] }>(`/projects/${pid}/team`).catch(() => ({ items: [] as Member[] })),
    ]).then(([w, t]) => { if (live) { setItems(w.items); setTeam(t.items); setError(null); } })
      .catch((e) => { if (live) { setItems([]); setError(e instanceof Error ? e.message : "Could not load the plan"); } });
    return () => { live = false; };
  }, [pid]);

  const project = projects?.find((p) => String(p.id) === pid);
  const model = useMemo(() => {
    const all = (items ?? []).filter((w) => w.kind !== "milestone");
    const subs = new Map<string, WorkItem[]>();
    all.forEach((w) => { if (w.parent_id) subs.set(w.parent_id, [...(subs.get(w.parent_id) ?? []), w]); });
    const who = (w: WorkItem) => (w.responsible_users ?? []).map((u) => person(u.id, u.full_name, team.find((m) => m.id === u.id)?.designation));
    const todayIso = today();
    const mine = (w: WorkItem) => !!me && (w.responsible_users ?? []).some((u) => u.id === me.id);
    const due = (w: WorkItem) => !w.is_closed && (w.is_overdue || (w.effective_finish ?? w.planned_finish ?? "9999") <= todayIso || w.status_category === "in_progress");
    const rank = (w: WorkItem) => (w.is_overdue ? 0 : w.status_category === "in_progress" ? 1 : 2);
    const pool = all.filter((w) => !w.parent_id && due(w));
    const shown = scope === "mine" ? pool.filter(mine) : pool;
    const otherCount = scope === "mine" ? pool.length - shown.length : 0;
    const ordered = [...shown].sort((a, b) => Number(!mine(a)) - Number(!mine(b)) || rank(a) - rank(b));
    const cards: Card[] = ordered.slice(0, 3).map((w) => {
      const k = subs.get(w.id) ?? [];
      const total = k.length || 1, done = k.length ? k.filter((x) => x.is_closed).length : w.is_closed ? 1 : 0;
      const label = w.is_overdue ? `${w.days_late}d late` : (w.effective_finish ?? w.planned_finish) === todayIso ? "Due today" : (w.status_raw ?? "Open");
      return { w, label, done, total, assignees: who(w) };
    });
    const n = all.length, done = all.filter((w) => w.is_closed).length, prog = all.filter((w) => !w.is_closed && w.status_category === "in_progress").length;
    const pc = (x: number) => (n ? Math.round((x / n) * 100) : 0);
    const stats = [{ label: "Done", value: pc(done), color: "var(--tk-purple)" }, { label: "In Progress", value: pc(prog), color: "var(--tk-orange)" }, { label: "Backlog", value: pc(n - done - prog), color: "var(--tk-sky)" }];
    const tally = new Map<string, { p: Person; points: number }>();
    all.filter((w) => w.is_closed).forEach((w) => who(w).forEach((p) => tally.set(p.id, { p, points: (tally.get(p.id)?.points ?? 0) + 1 })));
    const entries = [...tally.values()].sort((a, b) => b.points - a.points).slice(0, 3);
    const start = monday(new Date());
    const weeks: Week[] = Array.from({ length: 5 }, (_, i) => {
      const a = new Date(start); a.setUTCDate(a.getUTCDate() + (i - 2) * 7); // two weeks back, this week, two weeks ahead
      const b = new Date(a); b.setUTCDate(b.getUTCDate() + 6);
      const lo = a.toISOString().slice(0, 10), hi = b.toISOString().slice(0, 10);
      const within = (d: string | null) => !!d && d >= lo && d <= hi;
      return { label: a.toLocaleDateString(undefined, { day: "2-digit", month: "short", timeZone: "UTC" }), planned: all.filter((w) => within(w.planned_finish)).length, done: all.filter((w) => within(w.actual_finish)).length };
    });
    const planHref = `/projects/${pid}?tab=Plan`;
    const steps: Step[] = [
      { key: "team", title: "Build the team", text: "Add the people who will deliver this project, so work can be given to them.", done: team.length > 0, href: `/projects/${pid}?tab=Hierarchy`, cta: "Open the team" },
      { key: "plan", title: "Plan the work", text: "Add milestones and tasks, or bring in your tracker workbook.", done: n > 0, href: planHref, cta: "Open the plan" },
      { key: "owners", title: "Give tasks owners", text: "Choose who is responsible for each task. They are told as soon as it is assigned.", done: all.some((w) => (w.responsible_users ?? []).length > 0), href: planHref, cta: "Assign owners" },
      { key: "dates", title: "Set the dates", text: "Planned dates are what the late and at-risk alerts are measured against.", done: all.some((w) => !!w.planned_finish), href: planHref, cta: "Set dates" },
      { key: "progress", title: "Track progress", text: "Mark tasks done as work finishes and the rings, ranking and charts come alive.", done: done > 0, href: planHref, cta: "Update progress" },
    ];
    return { cards, stats, total: n, entries, weeks, steps, otherCount };
  }, [items, team, me, pid, scope]);

  const chosen = pick ?? model.cards[0]?.w.id ?? null;
  const loadMsgs = useCallback(async (id: string) => {
    try { setMsgs(await api<Cmt[]>(`/projects/${pid}/comments${qs({ entity_type: "work_item", entity_id: id })}`)); } catch { setMsgs([]); }
  }, [pid]);
  useEffect(() => { if (chosen && pid) void loadMsgs(chosen); else setMsgs([]); }, [chosen, pid, loadMsgs]);
  const send = async (body: string) => {
    if (!chosen) return;
    await api(`/projects/${pid}/comments`, { method: "POST", body: { entity_type: "work_item", entity_id: chosen, body } });
    await loadMsgs(chosen);
  };

  if (!projects) return <div className="tk"><p className="tk-empty">Loading…</p></div>;
  if (projects.length === 0) return <div className="tk"><p className="tk-empty">{error ?? "No projects yet. Create a project to see your workspace."}</p></div>;
  const members = team.map((m) => person(m.id, m.full_name, m.designation));
  const planHref = `/projects/${pid}?tab=Plan`;
  const chosenTitle = model.cards.find((c) => c.w.id === chosen)?.w.title ?? "";

  return (
    <div className="tk">
      <section className="tk-project">
        <div>
          <h2>{String(project?.name ?? "")}</h2>
          <div className="tk-project-sub">
            <span>{String(project?.code ?? "")}</span>
            {projects.length > 1 && (
              <select className="tk-select" aria-label="Choose a project" value={pid} onChange={(e) => { setPid(e.target.value); try { window.localStorage.setItem("wfx_ws_project", e.target.value); } catch { /* optional */ } }}>
                {projects.map((p) => <option key={String(p.id)} value={String(p.id)}>{String(p.code)} · {String(p.name)}</option>)}
              </select>
            )}
          </div>
        </div>
        <div className="tk-project-right">
          <AvatarStack people={members} size={50} max={3} />
          {can("projects:create") && <><div className="tk-divider" /><Link href="/projects/new" className="tk-btn-primary"><svg width="18" height="18" viewBox="0 0 24 24" stroke="#fff" fill="none" strokeWidth="2" aria-hidden="true"><path d="M12 4v16M4 12h16" /></svg>New Project</Link></>}
        </div>
      </section>
      {error && <p role="alert" className="tk-empty">{error}</p>}
      {!items ? <p className="tk-empty">Loading the plan…</p> : (
        <>
          {!hidden.includes(pid) && model.steps.some((x) => !x.done) && <Guide steps={model.steps} onHide={() => { const n = [...hidden, pid]; setHidden(n); try { window.localStorage.setItem("wfx_ws_guide_hidden", JSON.stringify(n)); } catch { /* optional */ } }} />}
          <div className="tk-row1">
            <TodayTasks cards={model.cards} selected={chosen} onPick={setPick} seeAllHref={planHref} scope={scope} onScope={setScope} otherCount={model.otherCount} />
            <Completed stats={model.stats} total={model.total} />
          </div>
          <div className="tk-row2">
            <Rank entries={model.entries} seeAllHref={planHref} />
            <Tracker weeks={model.weeks} seeAllHref={`/projects/${pid}?tab=Dashboard`} />
            <Chat title={chosenTitle} messages={msgs} meEmail={me?.email ?? ""} canSend={can("comments:write")} onSend={send} disabled={!chosen} />
          </div>
        </>
      )}
    </div>
  );
}
