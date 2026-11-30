"use client";

import { Send, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/cn";

export type Msg = { id: string; at: string; author: { id: string | null; name: string }; body: string; mentions: { id: string; name: string }[]; mine: boolean; deleted: boolean };
type Person = { id: string; name: string; designation: string | null };
const initials = (n: string) => n.split(" ").map((x) => x[0]).slice(0, 2).join("").toUpperCase();
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A message body with each tagged name picked out. */
export function Body({ text, mentions }: { text: string; mentions: { id: string; name: string }[] }) {
  if (!mentions.length) return <>{text}</>;
  const re = new RegExp(`(@(?:${mentions.map((m) => esc(m.name)).join("|")}))`, "g");
  return <>{text.split(re).map((part, i) => (i % 2 ? <span key={i} className="rounded bg-lavender-soft px-1 font-medium text-primary">{part}</span> : <span key={i}>{part}</span>))}</>;
}

/** The project's team chat: everyone on the project, tag people with @, new messages appear within seconds. */
export default function ChatTab({ projectId }: { projectId: string }) {
  const { me } = useAuth();
  const toast = useToast();
  const [items, setItems] = useState<Msg[] | null>(null);
  const [more, setMore] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [text, setText] = useState("");
  const [tagged, setTagged] = useState<Map<string, string>>(new Map());
  const [pick, setPick] = useState<{ q: string; at: number } | null>(null);
  const [sel, setSel] = useState(0);
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const stick = useRef(true); // keep the view at the newest message unless the reader has scrolled up
  const lastAt = useRef<string | null>(null);

  const markRead = useCallback(() => { api(`/projects/${projectId}/chat/read`, { method: "POST" }).catch(() => {}); }, [projectId]);
  const load = useCallback(async () => {
    try { setErr(null); const r = await api<{ items: Msg[]; has_more: boolean }>(`/projects/${projectId}/chat?size=50`); setItems(r.items); setMore(r.has_more); lastAt.current = r.items.at(-1)?.at ?? null; markRead(); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not load the chat"); }
  }, [projectId, markRead]);
  useEffect(() => { void load(); api<{ items: Person[] }>(`/projects/${projectId}/chat/people`).then((r) => setPeople(r.items)).catch(() => {}); }, [load, projectId]);

  // new messages: ask for what is newer every few seconds while the tab is open and visible
  useEffect(() => {
    const t = setInterval(async () => {
      if (document.visibilityState !== "visible" || !lastAt.current) return;
      try {
        const r = await api<{ items: Msg[] }>(`/projects/${projectId}/chat?after=${encodeURIComponent(lastAt.current)}`);
        if (r.items.length) { lastAt.current = r.items.at(-1)!.at; setItems((prev) => { const have = new Set((prev ?? []).map((m) => m.id)); return [...(prev ?? []), ...r.items.filter((m) => !have.has(m.id))]; }); markRead(); }
      } catch { /* a missed poll is picked up by the next one */ }
    }, 4000);
    return () => clearInterval(t);
  }, [projectId, markRead]);
  useEffect(() => { const el = list.current; if (el && stick.current) el.scrollTop = el.scrollHeight; }, [items]);

  const matches = useMemo(() => (pick ? people.filter((p) => p.id !== me?.id && p.name.toLowerCase().includes(pick.q.toLowerCase())).slice(0, 6) : []), [pick, people, me]);
  function onChange(v: string, caret: number) {
    setText(v);
    const m = /(^|\s)@([\w.\- ]{0,30})$/.exec(v.slice(0, caret));
    if (m) { setPick({ q: m[2], at: caret - m[2].length - 1 }); setSel(0); } else setPick(null);
  }
  function choose(p: Person) {
    if (!pick) return;
    const caret = box.current?.selectionStart ?? text.length;
    const next = `${text.slice(0, pick.at)}@${p.name} ${text.slice(caret)}`;
    setText(next); setTagged((t) => new Map(t).set(p.id, p.name)); setPick(null);
    requestAnimationFrame(() => { const pos = pick.at + p.name.length + 2; box.current?.focus(); box.current?.setSelectionRange(pos, pos); });
  }
  async function send() {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    const mentions = [...tagged].filter(([, name]) => body.includes(`@${name}`)).map(([id]) => id);
    try {
      const m = await api<Msg>(`/projects/${projectId}/chat`, { method: "POST", body: { body, mentions } });
      stick.current = true; lastAt.current = m.at;
      setItems((prev) => [...(prev ?? []), m]); setText(""); setTagged(new Map()); setPick(null);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not send"); } finally { setSending(false); }
  }
  async function older() {
    if (!items?.length) return;
    const el = list.current; const before = el?.scrollHeight ?? 0;
    const r = await api<{ items: Msg[]; has_more: boolean }>(`/projects/${projectId}/chat?before=${encodeURIComponent(items[0].at)}&size=50`);
    stick.current = false; setItems([...r.items, ...items]); setMore(r.has_more);
    requestAnimationFrame(() => { if (el) el.scrollTop = el.scrollHeight - before; });
  }
  async function remove(m: Msg) {
    try { await api(`/projects/${projectId}/chat/${m.id}`, { method: "DELETE" }); setItems((prev) => (prev ?? []).map((x) => (x.id === m.id ? { ...x, deleted: true, body: "", mentions: [] } : x))); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not remove it"); }
  }

  if (err) return <ErrorState description={err} onRetry={() => void load()} />;
  if (!items) return <Skeleton className="h-96 w-full" />;
  const isAdmin = me?.account_type === "admin";
  return (
    <section aria-label="Project chat" className="flex h-[min(70vh,640px)] min-h-[360px] flex-col overflow-hidden rounded-card border-[1.5px] border-card-edge bg-surface shadow-card">
      <div ref={list} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }} className="min-h-0 flex-1 space-y-1 overflow-y-auto px-4 py-4" role="log" aria-live="polite" aria-label="Messages">
        {more && <div className="flex justify-center pb-2"><button type="button" onClick={() => void older()} className="rounded-full bg-surface-2 px-4 py-1.5 text-small font-medium hover:bg-surface-3">Load earlier messages</button></div>}
        {items.length === 0 && <p className="py-16 text-center text-body text-fg-muted">No messages yet. Say hello to the team, and tag someone with @.</p>}
        {items.map((m, i) => {
          const d = day(m.at); const header = i === 0 || day(items[i - 1].at) !== d;
          const grouped = !header && i > 0 && items[i - 1].author.id === m.author.id && !items[i - 1].deleted && Date.parse(m.at) - Date.parse(items[i - 1].at) < 5 * 60_000;
          return (
            <div key={m.id}>
              {header && <div className="my-3 flex items-center gap-3 text-caption text-fg-subtle"><span className="h-px flex-1 bg-line" />{d}<span className="h-px flex-1 bg-line" /></div>}
              <div className={cn("group flex gap-3 rounded-ctl px-2 py-1 hover:bg-surface-2/60", grouped && "pt-0")}>
                <span className={cn("mt-0.5 grid size-8 shrink-0 place-items-center rounded-full text-small font-semibold", grouped ? "opacity-0" : m.mine ? "bg-primary text-brand-on" : "bg-lavender-soft text-primary")} aria-hidden>{initials(m.author.name)}</span>
                <div className="min-w-0 flex-1">
                  {!grouped && <div className="flex items-baseline gap-2"><b className="text-body">{m.mine ? "You" : m.author.name}</b><time dateTime={m.at} className="text-caption text-fg-subtle">{hhmm(m.at)}</time></div>}
                  {m.deleted ? <p className="text-small italic text-fg-subtle">This message was removed</p> : <p className="whitespace-pre-wrap break-words text-body text-fg"><Body text={m.body} mentions={m.mentions} /></p>}
                </div>
                {!m.deleted && (m.mine || isAdmin) && <button type="button" onClick={() => void remove(m)} aria-label="Remove this message" title="Remove" className="grid size-8 shrink-0 place-items-center rounded-full text-fg-subtle opacity-0 transition-opacity hover:bg-danger-soft hover:text-danger focus-visible:opacity-100 group-hover:opacity-100"><Trash2 className="size-4" aria-hidden /></button>}
              </div>
            </div>
          );
        })}
      </div>
      <div className="relative border-t border-line bg-surface p-3">
        {pick && matches.length > 0 && (
          <ul role="listbox" aria-label="People to tag" className="absolute bottom-full left-3 z-10 mb-1 w-72 overflow-hidden rounded-ctl border border-line bg-elevated shadow-modal">
            {matches.map((p, i) => <li key={p.id} role="option" aria-selected={i === sel}><button type="button" onMouseDown={(e) => { e.preventDefault(); choose(p); }} className={cn("flex w-full items-center gap-2 px-3 py-2 text-left text-body", i === sel ? "bg-brand-soft text-brand-fg" : "hover:bg-surface-2")}><span className="grid size-6 place-items-center rounded-full bg-lavender-soft text-caption font-semibold text-primary">{initials(p.name)}</span><span className="flex-1 truncate">{p.name}</span>{p.designation && <span className="text-caption text-fg-subtle">{p.designation}</span>}</button></li>)}
          </ul>
        )}
        <div className="flex items-end gap-2">
          <textarea ref={box} value={text} rows={2} maxLength={2000} aria-label="Write a message" placeholder="Write a message. Type @ to tag someone. Enter sends, Shift+Enter adds a line."
            onChange={(e) => onChange(e.target.value, e.target.selectionStart)}
            onKeyDown={(e) => {
              if (pick && matches.length) {
                if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => (s + 1) % matches.length); return; }
                if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => (s - 1 + matches.length) % matches.length); return; }
                if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); choose(matches[sel]); return; }
                if (e.key === "Escape") { setPick(null); return; }
              }
              if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); }
            }}
            className="max-h-40 min-h-11 flex-1 resize-none rounded-ctl border-[1.5px] border-line-strong bg-surface-2 px-3 py-2 text-body text-fg outline-none focus:border-brand focus:bg-surface" />
          <Button onClick={() => void send()} disabled={!text.trim() || sending} aria-label="Send"><Send className="size-4" aria-hidden />{sending ? "Sending…" : "Send"}</Button>
        </div>
      </div>
    </section>
  );
}
