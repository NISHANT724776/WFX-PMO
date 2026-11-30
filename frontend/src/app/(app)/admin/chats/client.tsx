"use client";

import { MessagesSquare, Search } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Body, type Msg } from "@/components/project/ChatTab";
import { PageContainer } from "@/components/ui/page-container";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";

type Chat = { project: { id: string; code: string; name: string }; messages: number; people: number; last_at: string; last_who: string; last_preview: string };
type Hit = Msg & { project: { id: string; code: string; name: string } };
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Admin: every project's team chat in one place. Read-only here; the team writes in the project's Chat tab. Removed messages are shown, marked. */
export default function AdminChats() {
  const [chats, setChats] = useState<Chat[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [thread, setThread] = useState<{ project: Chat["project"]; items: Msg[]; has_more: boolean } | null>(null);
  const [hits, setHits] = useState<Hit[] | null>(null);

  const load = useCallback(async () => { try { setErr(null); const r = await api<{ items: Chat[] }>("/chats"); setChats(r.items); setOpen((o) => o ?? r.items[0]?.project.id ?? null); } catch (e) { setErr(e instanceof Error ? e.message : "Could not load the chats"); } }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (open) api<NonNullable<typeof thread>>(`/chats/${open}`).then(setThread).catch(() => setThread(null)); }, [open]);
  useEffect(() => {
    const t = setTimeout(() => { if (q.trim().length >= 2) api<{ items: Hit[] }>(`/chats/search?q=${encodeURIComponent(q.trim())}`).then((r) => setHits(r.items)).catch(() => setHits([])); else setHits(null); }, 300);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <PageContainer title="Project chats" description="Every project's team chat. Read-only here: the team writes in each project's Chat tab. Removed messages are shown, marked as removed.">
      {err ? <ErrorState description={err} onRetry={() => void load()} /> : !chats ? <Skeleton className="h-96 w-full" /> : chats.length === 0 ? (
        <EmptyState title="No chats yet" description="When people on a project start talking in its Chat tab, the conversation appears here." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[20rem_1fr]">
          <div className="space-y-3">
            <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" aria-hidden /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search every chat" aria-label="Search every chat" className="h-10 w-full rounded-ctl border-[1.5px] border-line-strong bg-surface-2 pl-9 pr-3 text-body outline-none focus:border-brand" /></div>
            <ul className="space-y-2" aria-label="Projects with a chat">
              {chats.map((c) => (
                <li key={c.project.id}>
                  <button type="button" onClick={() => { setOpen(c.project.id); setHits(null); setQ(""); }} aria-pressed={open === c.project.id} className={cn("w-full rounded-card border-[1.5px] p-3 text-left transition-colors", open === c.project.id ? "border-primary bg-lavender-soft" : "border-card-edge bg-surface hover:bg-surface-2")}>
                    <div className="flex items-center justify-between gap-2"><b className="truncate text-body">{c.project.code}</b><span className="text-caption text-fg-subtle">{when(c.last_at)}</span></div>
                    <div className="truncate text-small text-fg-muted">{c.project.name}</div>
                    <div className="mt-1 truncate text-small"><b>{c.last_who}:</b> {c.last_preview}</div>
                    <div className="mt-1 text-caption text-fg-subtle">{c.messages} message{c.messages === 1 ? "" : "s"} · {c.people} {c.people === 1 ? "person" : "people"}</div>
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <section aria-label="Conversation" className="min-h-[24rem] rounded-card border-[1.5px] border-card-edge bg-surface p-4 shadow-card">
            {hits ? (
              <>
                <h2 className="mb-2 text-h3 font-semibold">{hits.length} match{hits.length === 1 ? "" : "es"} for “{q}”</h2>
                <ul className="divide-y divide-line">{hits.map((h) => <li key={h.id} className="py-2.5"><div className="text-small text-fg-muted"><Link href={`/projects/${h.project.id}?tab=Chat`} className="font-medium text-primary hover:underline">{h.project.code}</Link> · {h.author.name} · {when(h.at)}{h.deleted ? " · removed" : ""}</div><p className="text-body"><Body text={h.body} mentions={h.mentions} /></p></li>)}</ul>
              </>
            ) : !thread ? <Skeleton className="h-64 w-full" /> : (
              <>
                <div className="mb-3 flex items-center gap-2"><MessagesSquare className="size-5 text-primary" aria-hidden /><h2 className="text-h3 font-semibold">{thread.project.code} · {thread.project.name}</h2><Link href={`/projects/${thread.project.id}?tab=Chat`} className="ml-auto text-small text-primary hover:underline">Open the project chat</Link></div>
                <ol className="space-y-2.5">
                  {thread.items.map((m) => (
                    <li key={m.id} className="flex gap-3">
                      <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-lavender-soft text-small font-semibold text-primary" aria-hidden>{m.author.name.split(" ").map((x) => x[0]).slice(0, 2).join("").toUpperCase()}</span>
                      <div className="min-w-0 flex-1"><div className="flex items-baseline gap-2"><b className="text-body">{m.author.name}</b><time dateTime={m.at} className="text-caption text-fg-subtle">{when(m.at)}</time>{m.deleted && <span className="rounded-full bg-danger-soft px-2 text-caption font-medium text-danger">removed</span>}</div>
                        <p className={cn("whitespace-pre-wrap break-words text-body", m.deleted && "text-fg-muted line-through")}><Body text={m.body} mentions={m.mentions} /></p></div>
                    </li>
                  ))}
                </ol>
                {thread.has_more && <p className="mt-3 text-center text-small text-fg-muted">Showing the latest {thread.items.length} messages.</p>}
              </>
            )}
          </section>
        </div>
      )}
    </PageContainer>
  );
}
