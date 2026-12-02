import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CalendarPlus, ChevronDown, ChevronRight, MessageCircle, MapPin, Video, Users, Trash2, ArrowRightLeft, CheckCircle2, Circle, X, Share2, Copy, Download } from "lucide-react";
import ExportDialog, { type ExportRow } from "@/components/hr/ExportDialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { todayISO, toISODate, waLink } from "@/lib/crm";
import {
  INTERVIEW_RESULTS, INTERVIEW_STATUSES, RESULT_TONE, type Interview, levelOfKind, logEvent, needsTrial, setOutcome, positionAnswerOf, updateRow, useCrm,
} from "@/lib/hr/model";
import { EmptyState, NativeSelect, PageHeader, Pill, useAction, useHrUi } from "@/components/hr/ui";
import { fmtDay, fmtTime, fromIst, istDay, istInput } from "@/lib/hr/time";

const toLocalInput = (iso: string) => istInput(iso);
const dayLabel = (day: string) => fmtDay(day + "T12:00:00+05:30");
const timeLabel = (iso: string) => fmtTime(iso);

/** Step 4 (level "internal": our own screening) or Step 5 (level "client": client interview and any extra rounds). */
const InterviewsPage = ({ level }: { level: "internal" | "client" }) => {
  const crm = useCrm();
  const ui = useHrUi();
  const run = useAction();
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState("today");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [reschedule, setReschedule] = useState({ when: "", gap: "0" });
  const [share, setShare] = useState<{ text: string; phones: boolean } | null>(null);
  const [exportRows, setExportRows] = useState<ExportRow[] | null>(null);
  const jobFilter = params.get("job") ?? "";
  const today = todayISO();

  const list = useMemo(() => {
    const cutoff = new Date(Date.now() - 2 * 3600000).toISOString();
    return crm.interviews.filter((i) => {
      if (levelOfKind(i.kind) !== level) return false;
      const app = crm.application.get(i.application_id);
      if (!app || (jobFilter && app.job_id !== jobFilter)) return false;
      if (view === "today") return istDay(i.scheduled_at) === today && i.status !== "Cancelled";
      if (view === "upcoming") return i.scheduled_at >= cutoff && i.status !== "Cancelled";
      if (view === "pending") return (i.scheduled_at < cutoff || i.status === "Completed") && i.result === "Pending" && i.status !== "Cancelled";
      if (view === "past") return i.scheduled_at < cutoff;
      return true;
    }).sort((a, b) => (view === "upcoming" || view === "today" ? a.scheduled_at.localeCompare(b.scheduled_at) : b.scheduled_at.localeCompare(a.scheduled_at)));
  }, [crm.interviews, crm.application, view, jobFilter, level, today]);

  // A "session" = one vacancy on one day.
  const sessions = useMemo(() => {
    const m = new Map<string, { key: string; jobId: string; date: string; items: Interview[] }>();
    list.forEach((i) => {
      const app = crm.application.get(i.application_id)!;
      const date = istDay(i.scheduled_at);
      const key = `${app.job_id}|${date}`;
      if (!m.has(key)) m.set(key, { key, jobId: app.job_id, date, items: [] });
      m.get(key)!.items.push(i);
    });
    return [...m.values()];
  }, [list, crm.application]);

  const todayAll = crm.interviews.filter((i) => levelOfKind(i.kind) === level && i.status !== "Cancelled" && istDay(i.scheduled_at) === today);
  const todayDone = todayAll.filter((i) => i.status === "Completed").length;
  const isDone = (i: Interview) => i.status === "Completed";
  const pendingCount = crm.interviews.filter((i) => levelOfKind(i.kind) === level && (i.scheduled_at < new Date(Date.now() - 2 * 3600000).toISOString() || i.status === "Completed") && i.result === "Pending" && i.status !== "Cancelled").length;
  const jobsWithInterviews = [...new Set(crm.interviews.filter((i) => levelOfKind(i.kind) === level).map((i) => crm.application.get(i.application_id)?.job_id).filter(Boolean) as string[])];
  const selIds = [...selected].filter((id) => list.some((i) => i.id === id));

  const toggle = (id: string) => setSelected((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleSession = (items: Interview[]) => setSelected((p) => {
    const n = new Set(p); const all = items.every((i) => n.has(i.id));
    items.forEach((i) => (all ? n.delete(i.id) : n.add(i.id))); return n;
  });

  const candidateFor = (i: Interview) => { const a = crm.application.get(i.application_id); return a ? crm.candidate.get(a.candidate_id) : undefined; };

  const changeTime = async (i: Interview, local: string) => {
    if (!local) return;
    const iso = fromIst(local);
    const app = crm.application.get(i.application_id);
    await run(async () => {
      await updateRow("crm_interviews", i.id, { scheduled_at: iso, status: "Scheduled" });
      if (app) await logEvent({ candidate_id: app.candidate_id, job_id: app.job_id, application_id: app.id, kind: "interview", content: `${i.kind} rescheduled to ${new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })}` });
    }, { refresh: ["crm_interviews"] });
  };

  /**
   * Passed internal → Shortlisted for the client. Passed client interview → Trial (kitchen/bar roles)
   * or Selected / physical round. Passed trial or physical round → Documents.
   */
  const offerNextStep = async (ids: string[]) => {
    const seen = new Set<string>();
    const pairs = ids.map((id) => crm.interviews.find((i) => i.id === id)).flatMap((i) => {
      const a = i && crm.application.get(i.application_id);
      if (!i || !a || seen.has(a.id)) return [];
      seen.add(a.id);
      return [{ i, a }];
    });
    const ctxFor = (a: (typeof pairs)[number]["a"]) => ({ job: crm.job.get(a.job_id), candidate: crm.candidate.get(a.candidate_id), applications: crm.applications, documents: crm.documents });
    if (level === "internal") {
      const apps = pairs.map((p) => p.a).filter((a) => a.stage === "Internal Interview");
      if (!apps.length || !confirm(`${apps.length} candidate(s) passed the internal interview. Shortlist them for the client interview?`)) return;
      await run(async () => { for (const a of apps) await setOutcome(a, "Passed", ctxFor(a)); }, { refresh: ["all"] });
      toast({ title: `${apps.length} shortlisted for the client interview`, description: "Share the client's date, and schedule the client round once they confirm." });
      return;
    }
    const plan = pairs.flatMap(({ i, a }) => {
      const title = crm.job.get(a.job_id)?.title;
      if (a.stage === "Trial") return [{ a, outcome: "Trial passed" }];
      if (a.stage === "Physical Round") return [{ a, outcome: "Passed" }];
      if (a.stage !== "Client Interview") return [];
      if (/trial/i.test(i.kind)) return [{ a, outcome: "Passed – trial pending" }];
      return [{ a, outcome: needsTrial(title) ? "Passed – trial pending" : "" }];
    });
    const auto = plan.filter((p) => p.outcome);
    const ask = plan.filter((p) => !p.outcome);
    if (ask.length) {
      const selected = confirm(`${ask.length} candidate(s) passed the client interview.\n\nOK = Selected by the client (move to documents).\nCancel = the client wants a physical round.`);
      ask.forEach((p) => { p.outcome = selected ? "Selected" : "Passed – physical round"; });
    }
    const all = [...auto, ...ask];
    if (!all.length) return;
    await run(async () => { for (const p of all) await setOutcome(p.a, p.outcome, ctxFor(p.a)); }, { refresh: ["all"] });
    toast({ title: `Results saved for ${all.length} candidate(s)`, description: all.map((p) => `${crm.candidate.get(p.a.candidate_id)?.full_name}: ${p.outcome}`).join(" · ") });
  };

  const setResult = async (ids: string[], result: string) => {
    const ok = await run(async () => {
      const { error } = await supabase.from("crm_interviews").update({ result, ...(result !== "Pending" ? { status: "Completed" } : {}) }).in("id", ids);
      if (error) throw error;
      return true;
    }, { success: `${ids.length} marked ${result}`, refresh: ["crm_interviews"] });
    if (ok && result === "Passed") await offerNextStep(ids);
  };

  const setStatus = (ids: string[], status: string) => run(async () => {
    const { error } = await supabase.from("crm_interviews").update({ status }).in("id", ids);
    if (error) throw error;
  }, { success: `${ids.length} marked ${status}`, refresh: ["crm_interviews"] });

  /** Interview held: status Completed. The result (passed/failed) can be set now or later. */
  const markDone = (ids: string[], done = true) => run(async () => {
    const { error } = await supabase.from("crm_interviews").update({ status: done ? "Completed" : "Scheduled" }).in("id", ids);
    if (error) throw error;
  }, { success: done ? (ids.length === 1 ? "Marked as done" : `${ids.length} marked as done`) : "Marked as not done", refresh: ["crm_interviews"] });

  const remove = async (ids: string[]) => {
    if (!ids.length || !confirm(ids.length === 1 ? "Delete this interview? The candidate stays on the vacancy." : `Delete ${ids.length} interviews? The candidates stay on the vacancy.`)) return;
    const ok = await run(async () => {
      const { error } = await supabase.from("crm_interviews").delete().in("id", ids);
      if (error) throw error;
      return true;
    }, { success: ids.length === 1 ? "Interview deleted" : `${ids.length} interviews deleted`, refresh: ["crm_interviews"] });
    if (ok) setSelected((p) => { const n = new Set(p); ids.forEach((id) => n.delete(id)); return n; });
  };

  const bulkReschedule = async () => {
    if (!reschedule.when || !selIds.length) return;
    const start = new Date(fromIst(reschedule.when)).getTime();
    const gap = Number(reschedule.gap) * 60000;
    const ordered = list.filter((i) => selIds.includes(i.id));
    await run(async () => {
      for (let k = 0; k < ordered.length; k++) {
        await updateRow("crm_interviews", ordered[k].id, { scheduled_at: new Date(start + gap * k).toISOString(), status: "Scheduled", result: "Pending" });
      }
    }, { success: `${ordered.length} interview(s) rescheduled`, refresh: ["crm_interviews"] });
    setSelected(new Set());
  };

  /** Plain-text schedule for the interviewer: today's interviews (respecting the vacancy filter), by vacancy, in time order. */
  const scheduleText = (phones: boolean) => {
    const items = todayAll
      .filter((i) => { const a = crm.application.get(i.application_id); return a && (!jobFilter || a.job_id === jobFilter); })
      .sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
    const groups = new Map<string, Interview[]>();
    items.forEach((i) => { const jid = crm.application.get(i.application_id)!.job_id; groups.set(jid, [...(groups.get(jid) || []), i]); });
    const lines = [`*${level === "internal" ? "Internal" : "Client"} interview schedule – ${dayLabel(today)}*`, `Total: ${items.length} candidate(s)`, ""];
    groups.forEach((list, jid) => {
      const j = crm.job.get(jid);
      const client = j?.client_id ? crm.client.get(j.client_id) : undefined;
      const f = list[0];
      lines.push(`*${j?.title ?? "Vacancy"}*${[j?.location, client?.name].filter(Boolean).map((x) => " · " + x).join("")}`);
      lines.push(`${f.kind} · ${f.mode}${f.location ? " · " + f.location : ""}`);
      list.forEach((i, k) => {
        const c = candidateFor(i);
        const pos = c ? positionAnswerOf(c) : "";
        lines.push(`${k + 1}. ${timeLabel(i.scheduled_at)} – ${c?.full_name ?? "Candidate"}${pos ? " (" + pos + ")" : ""}${phones && c?.phone ? " · " + c.phone : ""}${i.status === "Completed" ? " ✓ done" : ""}`);
      });
      lines.push("");
    });
    lines.push("– Alba Enterprise");
    return lines.join("\n");
  };
  const copyShare = async () => {
    if (!share) return;
    try { await navigator.clipboard.writeText(share.text); toast({ title: "Schedule copied", description: "Paste it in WhatsApp, email or a note." }); }
    catch { toast({ title: "Could not copy", description: "Select the text and copy it manually.", variant: "destructive" }); }
  };
  const downloadShare = () => {
    if (!share) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([share.text.replace(/\*/g, "")], { type: "text/plain;charset=utf-8" }));
    a.download = `Interview_schedule_${today}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  /** Everything on screen (tab + vacancy filter, or just the ticked ones), in real time order. */
  const openExport = () => {
    const src = selIds.length ? list.filter((i) => selIds.includes(i.id)) : list;
    const rows = [...src].sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at)).flatMap((i) => {
      const a = crm.application.get(i.application_id);
      const c = a ? crm.candidate.get(a.candidate_id) : undefined;
      const j = a ? crm.job.get(a.job_id) : undefined;
      return a && c ? [{ c, a, iv: i, jobTitle: j?.title, branch: j?.location?.trim() || "" }] : [];
    });
    if (!rows.length) { toast({ title: "No interviews to export here" }); return; }
    setExportRows(rows);
  };
  const viewName = { today: "Today", upcoming: "Upcoming", pending: "Awaiting result", past: "Past", all: "All" }[view] ?? view;
  const exportJob = jobFilter ? crm.job.get(jobFilter) : undefined;
  const levelName = level === "internal" ? "Internal interview" : "Client interview";

  const inviteText = (i: Interview) => {
    const c = candidateFor(i);
    const app = crm.application.get(i.application_id);
    const j = app ? crm.job.get(app.job_id) : undefined;
    const client = j?.client_id ? crm.client.get(j.client_id) : undefined;
    return [
      `Dear ${c?.full_name.split(" ")[0] ?? "Candidate"},`,
      `Your ${i.kind.toLowerCase()} for ${j?.title ?? "the position"}${client ? ` at ${client.name}` : ""} is scheduled on ${new Date(i.scheduled_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long" })} at ${timeLabel(i.scheduled_at)}.`,
      i.mode === "Online" ? (i.location ? `Meeting link: ${i.location}` : "We will share the meeting link shortly.") : i.location ? `Venue: ${i.location}` : "",
      i.interviewer ? `You will meet: ${i.interviewer}` : "",
      i.feedback ? `Note: ${i.feedback}` : "",
      "Please reply to confirm. – Alba Enterprise",
    ].filter(Boolean).join("\n");
  };

  return (
    <div>
      <PageHeader step={level === "internal" ? 4 : 5} title={level === "internal" ? "Internal Interview" : "Client Interview & Selection"}
        subtitle={level === "internal"
          ? "Your own screening interview. Schedule a whole batch in one go; candidates who pass move on to the client interview (Step 5)."
          : "The client's final interview plus any trial, physical or extra round. Add as many rounds as the client wants; when all are passed, move the candidate to documents."}
        actions={<>
          <Button onClick={() => ui.openBulkSchedule(jobFilter || undefined, level)}><Users className="w-4 h-4 mr-1" />{level === "client" ? "Schedule client round for many" : "Schedule many at once"}</Button>
          <Button variant="outline" onClick={() => ui.openSchedule(undefined, level)}><CalendarPlus className="w-4 h-4 mr-1" />Schedule one</Button>
          <Button variant="outline" onClick={openExport} title="Excel of the interviews shown below, in time order"><Download className="w-4 h-4 mr-1" />Export schedule</Button>
        </>} />

      <div className="flex flex-wrap items-center gap-3 mb-5">
        <Tabs value={view} onValueChange={(v) => { setView(v); setSelected(new Set()); }}>
          <TabsList>
            <TabsTrigger value="today">Today {todayAll.length ? `(${todayAll.length})` : ""}</TabsTrigger>
            <TabsTrigger value="upcoming">Upcoming</TabsTrigger>
            <TabsTrigger value="pending">Awaiting result {pendingCount ? `(${pendingCount})` : ""}</TabsTrigger>
            <TabsTrigger value="past">Past</TabsTrigger>
            <TabsTrigger value="all">All</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="w-80 max-w-full">
          <NativeSelect value={jobFilter} onChange={(v) => { if (v) params.set("job", v); else params.delete("job"); setParams(params, { replace: true }); setSelected(new Set()); }}
            placeholder="Filter by vacancy (all)" className="bg-card"
            options={jobsWithInterviews.map((id) => crm.job.get(id)).filter(Boolean).map((j) => ({ value: j!.id, label: [j!.title, j!.location].filter(Boolean).join(" · ") }))} />
        </div>
        {jobFilter && (
          <Button size="sm" variant="ghost" onClick={() => { params.delete("job"); setParams(params, { replace: true }); setSelected(new Set()); }}>
            <X className="w-4 h-4 mr-1" />Show all vacancies
          </Button>
        )}
      </div>

      {view === "today" && todayAll.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border bg-card px-4 py-3 text-sm">
          <span className="font-semibold">Today · {dayLabel(today)}</span>
          <span className="text-muted-foreground">{todayAll.length} interview(s) across all vacancies</span>
          <Pill tone="bg-emerald-100 text-emerald-800 border-emerald-200">{todayDone} done</Pill>
          <Pill tone="bg-slate-100 text-slate-700 border-slate-200">{todayAll.length - todayDone} remaining</Pill>
          <div className="h-2 flex-1 min-w-[120px] rounded-full bg-muted overflow-hidden"><div className="h-full bg-emerald-500" style={{ width: `${(todayDone / todayAll.length) * 100}%` }} /></div>
          <Button size="sm" variant="outline" onClick={() => setShare({ text: scheduleText(false), phones: false })}><Share2 className="w-4 h-4 mr-1" />Share today's schedule</Button>
        </div>
      )}

      {selIds.length > 0 && (
        <div className="sticky top-16 z-10 mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-primary/30 bg-card shadow-sm px-4 py-3 text-sm">
          <span className="font-semibold mr-1">{selIds.length} selected</span>
          <Button size="sm" onClick={() => markDone(selIds)}><CheckCircle2 className="w-4 h-4 mr-1" />Mark done</Button>
          <Button size="sm" variant="outline" className="text-emerald-700" onClick={() => setResult(selIds, "Passed")}>Passed</Button>
          <Button size="sm" variant="outline" className="text-orange-700" onClick={() => setResult(selIds, "On Hold")}>On hold</Button>
          <Button size="sm" variant="outline" className="text-rose-700" onClick={() => setResult(selIds, "Failed")}>Failed</Button>
          <Button size="sm" variant="outline" onClick={() => setStatus(selIds, "No-show")}>No-show</Button>
          <span className="mx-1 h-6 w-px bg-border" />
          <span className="text-muted-foreground">Reschedule:</span>
          <input type="datetime-local" value={reschedule.when} onChange={(e) => setReschedule({ ...reschedule, when: e.target.value })} className="h-9 rounded-md border px-2 bg-background" />
          <select value={reschedule.gap} onChange={(e) => setReschedule({ ...reschedule, gap: e.target.value })} className="h-9 rounded-md border px-2 bg-background">
            <option value="0">same time</option><option value="10">every 10 min</option><option value="15">every 15 min</option><option value="30">every 30 min</option><option value="60">every hour</option>
          </select>
          <Button size="sm" onClick={bulkReschedule} disabled={!reschedule.when}>Apply</Button>
          <Button size="sm" variant="outline" className="ml-auto" onClick={() => ui.openMove([...new Set(selIds.map((id) => list.find((i) => i.id === id)?.application_id).filter(Boolean) as string[])])}><ArrowRightLeft className="w-4 h-4 mr-1" />Move to requirement</Button>
          <Button size="sm" variant="outline" className="text-rose-700" onClick={() => remove(selIds)}><Trash2 className="w-4 h-4 mr-1" />Delete</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
        </div>
      )}

      {sessions.length === 0 ? (
        <EmptyState icon={Video} title={view === "pending" ? "All results recorded" : view === "today" ? "No interviews today" : "No interviews here"}
          text={level === "internal" ? "Use “Schedule many at once” to set up internal interviews for everyone on a vacancy." : "Candidates who pass the internal interview appear in Step 5. Schedule their client interview, trial or extra rounds here."}
          action={<Button onClick={() => ui.openBulkSchedule(jobFilter || undefined, level)}>Schedule many at once</Button>} />
      ) : (
        <div className="space-y-4">
          {sessions.map((s) => {
            const j = crm.job.get(s.jobId);
            const client = j?.client_id ? crm.client.get(j.client_id) : undefined;
            const counts = { Passed: 0, Failed: 0, "On Hold": 0, Pending: 0 } as Record<string, number>;
            s.items.forEach((i) => { counts[i.result] = (counts[i.result] || 0) + 1; });
            const isOpen = !collapsed.has(s.key);
            const allSel = s.items.every((i) => selected.has(i.id));
            const first = s.items[0];
            return (
              <div key={s.key} className="rounded-xl border bg-card overflow-hidden">
                <div className="flex flex-wrap items-center gap-3 px-4 py-3 bg-muted/40 border-b">
                  <Checkbox checked={allSel} onCheckedChange={() => toggleSession(s.items)} aria-label="Select whole session" />
                  <button className="flex items-center gap-2 text-left flex-1 min-w-[240px]" onClick={() => setCollapsed((p) => { const n = new Set(p); if (n.has(s.key)) n.delete(s.key); else n.add(s.key); return n; })}>
                    {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                    <span>
                      <span className="font-semibold">{j?.title ?? "Requirement"}</span>
                      <span className="text-muted-foreground">{[j?.location, client?.name].filter(Boolean).map((x) => ` · ${x}`).join("")}</span>
                      <span className={`block text-xs ${s.date === today ? "text-primary font-semibold" : "text-muted-foreground"}`}>
                        {s.date === today ? "Today · " : ""}{dayLabel(s.date)} · {s.items.length} candidate(s) · {first.kind}, {first.mode}{first.location ? ` · ${first.location}` : ""}
                      </span>
                    </span>
                  </button>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    {s.items.some((i) => !isDone(i))
                      ? <Button size="sm" variant="outline" className="h-7 text-xs text-emerald-700" onClick={() => markDone(s.items.filter((i) => !isDone(i)).map((i) => i.id))}><CheckCircle2 className="w-3.5 h-3.5 mr-1" />Mark all done</Button>
                      : <Pill tone="bg-emerald-100 text-emerald-800 border-emerald-200">✓ All done</Pill>}
                    <Pill tone={RESULT_TONE.Passed}>{counts.Passed} passed</Pill>
                    <Pill tone={RESULT_TONE["On Hold"]}>{counts["On Hold"]} on hold</Pill>
                    <Pill tone={RESULT_TONE.Failed}>{counts.Failed} failed</Pill>
                    <Pill tone={RESULT_TONE.Pending}>{counts.Pending} pending</Pill>
                  </div>
                </div>
                {isOpen && (
                  <div className="divide-y">
                    {s.items.map((i) => {
                      const c = candidateFor(i);
                      return (
                        <div key={i.id} className={`flex flex-wrap items-center gap-3 px-4 py-2.5 ${selected.has(i.id) ? "bg-primary/5" : isDone(i) ? "bg-emerald-50/60" : ""}`}>
                          <Checkbox checked={selected.has(i.id)} onCheckedChange={() => toggle(i.id)} aria-label={`Select ${c?.full_name}`} />
                          <input type="datetime-local" defaultValue={toLocalInput(i.scheduled_at)} key={i.scheduled_at}
                            onBlur={(e) => e.target.value && e.target.value !== toLocalInput(i.scheduled_at) && changeTime(i, e.target.value)}
                            className="h-9 rounded-md border px-2 text-sm bg-background w-[200px]" title="Change this candidate's time" />
                          <button onClick={() => ui.openApplication(i.application_id)} className="flex-1 min-w-[180px] text-left">
                            <span className="font-medium hover:text-primary block">{c?.full_name}{isDone(i) && <CheckCircle2 className="inline w-4 h-4 ml-1.5 text-emerald-600 -mt-0.5" />}</span>
                            <span className="text-xs text-muted-foreground">{[c?.phone, c ? positionAnswerOf(c) : null].filter(Boolean).join(" · ")}</span>
                          </button>
                          {c?.phone && (
                            <Button size="sm" variant="ghost" className="text-emerald-700" asChild title="Send interview details on WhatsApp">
                              <a href={`${waLink(c.phone)}?text=${encodeURIComponent(inviteText(i))}`} target="_blank" rel="noopener noreferrer"><MessageCircle className="w-4 h-4 mr-1" />Invite</a>
                            </Button>
                          )}
                          {isDone(i)
                            ? <Button size="sm" variant="ghost" className="h-9 text-emerald-700" onClick={() => markDone([i.id], false)} title="Click to mark as not done"><CheckCircle2 className="w-4 h-4 mr-1" />Done</Button>
                            : <Button size="sm" variant="outline" className="h-9" onClick={() => markDone([i.id])} title="Interview held"><Circle className="w-4 h-4 mr-1" />Mark done</Button>}
                          <div className="w-32"><NativeSelect value={i.status} onChange={(v) => setStatus([i.id], v)} options={INTERVIEW_STATUSES} className="h-9" /></div>
                          <div className="w-28"><NativeSelect value={i.result} onChange={(v) => setResult([i.id], v)} options={INTERVIEW_RESULTS} className={`h-9 ${RESULT_TONE[i.result] ?? ""}`} /></div>
                          <Button size="icon" variant="ghost" className="h-9 w-9 text-muted-foreground hover:text-primary" onClick={() => ui.openMove([i.application_id])} title="Move to another requirement" aria-label={`Move ${c?.full_name} to another requirement`}><ArrowRightLeft className="w-4 h-4" /></Button>
                          <Button size="icon" variant="ghost" className="h-9 w-9 text-muted-foreground hover:text-rose-700" onClick={() => remove([i.id])} title="Delete interview" aria-label={`Delete interview for ${c?.full_name}`}><Trash2 className="w-4 h-4" /></Button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      <ExportDialog open={!!exportRows} onOpenChange={(v) => !v && setExportRows(null)} rows={exportRows ?? []}
        title={`${levelName.toLowerCase()} schedule`}
        heading={{
          title: "Interview Schedule",
          subtitle: [levelName + "s", viewName, exportJob ? exportJob.title : "All vacancies", `${exportRows?.length ?? 0} candidate(s) · in time order`].join("  ·  "),
        }}
        filename={`${level === "internal" ? "Internal" : "Client"}_interview_schedule_${viewName.replace(/\s+/g, "_")}_${today}.xlsx`}
        preset={["iv_date", "iv_time", "full_name", "position", "branch", "iv_round", "iv_mode", "experience", "current_employer", "expected_salary", "cv_url"]}
        storeKey={`hr.scheduleExportCols.${level}`} />
      <Dialog open={!!share} onOpenChange={(v) => !v && setShare(null)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Today's schedule for the interviewer</DialogTitle>
            <DialogDescription>Name, position and time{jobFilter ? " for the selected vacancy" : " for all vacancies"}. You can edit the text before sending.</DialogDescription>
          </DialogHeader>
          {share && (
            <>
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <Checkbox checked={share.phones} onCheckedChange={(v) => setShare({ text: scheduleText(!!v), phones: !!v })} />Include candidates' phone numbers
              </label>
              <Textarea value={share.text} onChange={(e) => setShare({ ...share, text: e.target.value })} rows={14} className="font-mono text-sm" />
            </>
          )}
          <DialogFooter className="gap-2 sm:gap-2">
            <Button variant="outline" onClick={downloadShare}>Download .txt</Button>
            <Button variant="outline" onClick={copyShare}><Copy className="w-4 h-4 mr-1" />Copy</Button>
            <Button className="bg-emerald-600 hover:bg-emerald-700" asChild>
              <a href={`https://wa.me/?text=${encodeURIComponent(share?.text ?? "")}`} target="_blank" rel="noopener noreferrer"><MessageCircle className="w-4 h-4 mr-1" />Send on WhatsApp</a>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {sessions.length > 0 && (
        <p className="text-xs text-muted-foreground mt-4 flex items-center gap-1">
          <MapPin className="w-3 h-3" />Tip: tick the box on a session header to select all its candidates, then mark results or reschedule them together.
        </p>
      )}
    </div>
  );
};

export default InterviewsPage;
