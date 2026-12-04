import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ClipboardList, Search, UserCheck, Video, Handshake, FileCheck2, FileSignature, HeartHandshake, type LucideIcon,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { toISODate, todayISO } from "@/lib/crm";

type Tables = Database["public"]["Tables"];
export type Client = Tables["crm_clients"]["Row"];
export type Job = Tables["crm_jobs"]["Row"];
export type Candidate = Tables["crm_candidates"]["Row"];
export type Application = Tables["crm_applications"]["Row"];
export type Interview = Tables["crm_interviews"]["Row"];
export type CrmDocument = Tables["crm_documents"]["Row"];
export type Followup = Tables["crm_followups"]["Row"];
export type Task = Tables["crm_tasks"]["Row"];
export type Activity = Tables["crm_activities"]["Row"];

export type CrmTable =
  | "crm_clients" | "crm_jobs" | "crm_candidates" | "crm_applications" | "crm_interviews"
  | "crm_documents" | "crm_followups" | "crm_tasks" | "crm_activities";

/** Untyped handle for the generic helpers below (table names are passed in at runtime). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as unknown as SupabaseClient<any>;

// ---------------------------------------------------------------------------
// The 8-step process
// ---------------------------------------------------------------------------

export interface ProcessStep {
  n: number;
  title: string;
  short: string;
  description: string;
  icon: LucideIcon;
  path: string;
}

export const PROCESS_STEPS: ProcessStep[] = [
  { n: 1, title: "Requirement Analysis", short: "Requirements", description: "Understand the property, departments, positions and timelines.", icon: ClipboardList, path: "/hr/requirements" },
  { n: 2, title: "Candidate Sourcing", short: "Sourcing", description: "Find suitable candidates from the network and database.", icon: Search, path: "/hr/candidates" },
  { n: 3, title: "Pre-screening", short: "Pre-screening", description: "Ask candidates for pre-screening; skill, experience, communication and grooming checks.", icon: UserCheck, path: "/hr/screening" },
  { n: 4, title: "Internal Interview", short: "Internal", description: "Our internal pre-screening interview. Passed candidates are shortlisted for the client.", icon: Video, path: "/hr/interviews" },
  { n: 5, title: "Client Interview & Selection", short: "Client", description: "Client interview, then trial (kitchen/bar roles) or physical round, until selected.", icon: Handshake, path: "/hr/client-interviews" },
  { n: 6, title: "Document Verification", short: "Documents", description: "Check documents, experience and references.", icon: FileCheck2, path: "/hr/documents" },
  { n: 7, title: "Offer & Joining", short: "Offers", description: "Coordinate offers, joining dates and reporting.", icon: FileSignature, path: "/hr/offers" },
  { n: 8, title: "Follow-up & Support", short: "Follow-ups", description: "Support after joining to ensure client satisfaction.", icon: HeartHandshake, path: "/hr/followups" },
];

/** Pipeline stages for a candidate on a requirement, mapped to the process step they belong to. */
export const STAGES = [
  { value: "Sourced", step: 2, tone: "bg-slate-100 text-slate-700 border-slate-200", dot: "bg-slate-400" },
  { value: "Pre-screening", step: 3, tone: "bg-sky-100 text-sky-800 border-sky-200", dot: "bg-sky-500" },
  { value: "Internal Interview", step: 4, tone: "bg-amber-100 text-amber-800 border-amber-200", dot: "bg-amber-500" },
  { value: "Shortlisted", step: 5, tone: "bg-indigo-100 text-indigo-800 border-indigo-200", dot: "bg-indigo-500" },
  { value: "Client Interview", step: 5, tone: "bg-orange-100 text-orange-800 border-orange-200", dot: "bg-orange-500" },
  { value: "Trial", step: 5, tone: "bg-fuchsia-100 text-fuchsia-800 border-fuchsia-200", dot: "bg-fuchsia-500" },
  { value: "Physical Round", step: 5, tone: "bg-violet-100 text-violet-800 border-violet-200", dot: "bg-violet-500" },
  { value: "Documents", step: 6, tone: "bg-cyan-100 text-cyan-800 border-cyan-200", dot: "bg-cyan-500" },
  { value: "Offer", step: 7, tone: "bg-lime-100 text-lime-800 border-lime-200", dot: "bg-lime-500" },
  { value: "Joined", step: 7, tone: "bg-emerald-100 text-emerald-800 border-emerald-200", dot: "bg-emerald-500" },
  { value: "Rejected", step: 0, tone: "bg-rose-100 text-rose-800 border-rose-200", dot: "bg-rose-500" },
  { value: "Dropped", step: 0, tone: "bg-zinc-100 text-zinc-600 border-zinc-200", dot: "bg-zinc-400" },
] as const;

export const STAGE_VALUES = STAGES.map((s) => s.value) as string[];
export const ACTIVE_STAGES = STAGE_VALUES.filter((s) => !["Joined", "Rejected", "Dropped"].includes(s));
export const stageTone = (s: string) => STAGES.find((x) => x.value === s)?.tone ?? "bg-muted text-muted-foreground border-border";
export const stageIndex = (s: string) => STAGE_VALUES.indexOf(s);

/** Kitchen, bakery and bar roles always have a trial after the client interview; others may get a physical round. */
export const needsTrial = (title?: string | null) =>
  /chef|cook|commi|cdp|bak|pastry|patiss|tandoor|halwai|bartend|mixolog|barista|bar tender/i.test(title || "");

/** Stage dropdown for a vacancy: Trial for trial roles, Physical Round for the rest (plus the current stage). */
export const stagesForJob = (title?: string | null, current?: string) => {
  const trial = needsTrial(title);
  return STAGE_VALUES.filter((s) => s === current || (s === "Trial" ? trial : s === "Physical Round" ? !trial : true));
};

/** What happened at each stage. Picking some results moves the candidate on automatically (see OUTCOME_MOVES). */
export const OUTCOMES: Record<string, string[]> = {
  "Sourced": ["Contacted", "No response", "Not interested"],
  "Pre-screening": ["Pre-screening asked", "Responded", "No response", "Not interested"],
  "Internal Interview": ["Scheduled", "Passed", "On hold", "Failed", "No-show"],
  "Shortlisted": ["Client date shared", "Availability confirmed", "Not available"],
  "Client Interview": ["Scheduled", "Passed – trial pending", "Passed – physical round", "Selected", "On hold", "Rejected by client", "Dropped by client", "No-show"],
  "Trial": ["Trial pending", "Trial scheduled", "Trial passed", "Trial failed", "No-show"],
  "Physical Round": ["Invitation sent", "Scheduled", "Passed", "Failed", "No-show"],
  "Documents": ["Pending", "Partially received", "Verified"],
  "Offer": ["Offer letter awaited", "Offer letter sent", "Offer accepted", "Offer declined"],
  "Joined": ["Invoice pending", "Invoice sent", "Payment received"],
  "Rejected": ["Failed internal interview", "Rejected by client", "Failed trial", "Failed physical round", "Not suitable"],
  "Dropped": ["Not interested", "Not responding", "Took another offer", "Salary mismatch", "Dropped by client"],
};
/** stage|result -> [next stage, result there]. */
export const OUTCOME_MOVES: Record<string, [string, string | null]> = {
  "Internal Interview|Passed": ["Shortlisted", null],
  "Internal Interview|Failed": ["Rejected", "Failed internal interview"],
  "Client Interview|Passed – trial pending": ["Trial", "Trial pending"],
  "Client Interview|Passed – physical round": ["Physical Round", "Invitation sent"],
  "Client Interview|Selected": ["Documents", "Pending"],
  "Client Interview|Rejected by client": ["Rejected", "Rejected by client"],
  "Client Interview|Dropped by client": ["Dropped", "Dropped by client"],
  "Trial|Trial passed": ["Documents", "Pending"],
  "Trial|Trial failed": ["Rejected", "Failed trial"],
  "Physical Round|Passed": ["Documents", "Pending"],
  "Physical Round|Failed": ["Rejected", "Failed physical round"],
  "Documents|Verified": ["Offer", "Offer letter awaited"],
  "Offer|Offer accepted": ["Joined", "Invoice pending"],
};
export const OUTCOME_TONE = (o?: string | null) =>
  !o ? "" : /passed|selected|verified|accepted|confirmed|payment received|responded/i.test(o) ? "bg-emerald-50 text-emerald-800 border-emerald-200"
    : /fail|reject|declin|not |no-show|no response|dropped|mismatch|took another/i.test(o) ? "bg-rose-50 text-rose-800 border-rose-200"
      : /hold|pending|awaited/i.test(o) ? "bg-amber-50 text-amber-800 border-amber-200" : "bg-sky-50 text-sky-800 border-sky-200";

export const CLIENT_STATUSES = ["Active", "Prospect", "On Hold", "Inactive"];
export const PROPERTY_TYPES = ["Hotel", "Resort", "Boutique Hotel", "Service Apartment", "Restaurant", "Banquet / Events", "Cloud Kitchen", "Club", "Hospital / Facility", "Other"];
export const JOB_STATUSES = ["Open", "On Hold", "Filled", "Closed"];
export const PRIORITIES = ["Low", "Normal", "High", "Urgent"];
export const LEVELS = ["Junior / Entry", "Supervisory", "Managerial", "Senior / HOD"];
/** Step 4: our own rounds. Step 5: the client's rounds (several are allowed per candidate). */
export const INTERNAL_KINDS = ["Internal Screening", "Telephonic Screening", "Video Call Screening", "HR Round"];
export const CLIENT_KINDS = ["Client Interview", "Final Interview", "Cooking Trial", "Service Trial", "Physical / Trade Test", "Extra Round"];
export const INTERVIEW_KINDS = [...INTERNAL_KINDS, ...CLIENT_KINDS];
export type InterviewLevel = "internal" | "client";
export const levelOfKind = (kind: string): InterviewLevel => (INTERNAL_KINDS.includes(kind) ? "internal" : "client");
/** Pipeline stage a candidate moves to when an interview of this kind is scheduled. */
export const stageForLevel = (level: InterviewLevel) => (level === "internal" ? "Internal Interview" : "Client Interview");
/** Stage for a specific round: trials and physical rounds have their own stage. */
export const stageForKind = (kind: string) =>
  /trial/i.test(kind) ? "Trial" : /physical|trade test/i.test(kind) ? "Physical Round" : stageForLevel(levelOfKind(kind));
export const INTERVIEW_MODES = ["In-person", "Online", "On-site", "Phone"];
export const INTERVIEW_STATUSES = ["Scheduled", "Completed", "Rescheduled", "No-show", "Cancelled"];
export const INTERVIEW_RESULTS = ["Pending", "Passed", "On Hold", "Failed"];
export const DOC_TYPES = [
  "ID Proof (Aadhaar)", "PAN Card", "Address Proof", "Education Certificates", "Experience Letters",
  "Relieving Letter", "Last 3 Salary Slips", "Passport Photo", "Reference Check", "Police Verification",
];
export const DEFAULT_DOCS = DOC_TYPES.slice(0, 5).concat(["Passport Photo", "Reference Check"]);
export const DOC_STATUSES = ["Pending", "Received", "Verified", "Rejected"];
export const OFFER_STATUSES = ["Draft", "Sent", "Accepted", "Declined", "Negotiating"];
export const FOLLOWUP_PLAN = [
  { days: 1, title: "Day 1: joining confirmation" },
  { days: 7, title: "Day 7: settling-in check" },
  { days: 30, title: "Day 30: candidate & client feedback" },
  { days: 90, title: "Day 90: replacement period review" },
];

export const PRIORITY_TONE: Record<string, string> = {
  Low: "bg-slate-100 text-slate-600 border-slate-200",
  Normal: "bg-sky-50 text-sky-700 border-sky-200",
  High: "bg-amber-100 text-amber-800 border-amber-200",
  Urgent: "bg-rose-100 text-rose-800 border-rose-200",
};
export const JOB_STATUS_TONE: Record<string, string> = {
  Open: "bg-emerald-100 text-emerald-800 border-emerald-200",
  "On Hold": "bg-orange-100 text-orange-800 border-orange-200",
  Filled: "bg-sky-100 text-sky-800 border-sky-200",
  Closed: "bg-zinc-100 text-zinc-600 border-zinc-200",
};
export const RESULT_TONE: Record<string, string> = {
  Pending: "bg-slate-100 text-slate-700 border-slate-200",
  Passed: "bg-emerald-100 text-emerald-800 border-emerald-200",
  "On Hold": "bg-orange-100 text-orange-800 border-orange-200",
  Failed: "bg-rose-100 text-rose-800 border-rose-200",
};
export const DOC_TONE: Record<string, string> = {
  Pending: "bg-slate-100 text-slate-700 border-slate-200",
  Received: "bg-sky-100 text-sky-800 border-sky-200",
  Verified: "bg-emerald-100 text-emerald-800 border-emerald-200",
  Rejected: "bg-rose-100 text-rose-800 border-rose-200",
};

export const screeningScore = (a: Application) => {
  const s = [a.score_skill, a.score_experience, a.score_communication, a.score_grooming].filter((v): v is number => v != null);
  return s.length ? s.reduce((x, y) => x + y, 0) / s.length : null;
};

export const addDays = (iso: string, days: number) => {
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() + days);
  return toISODate(d);
};

// ---------------------------------------------------------------------------
// Data loading (React Query keeps every screen in sync)
// ---------------------------------------------------------------------------

const fetchAll = async <T,>(table: CrmTable, order = "created_at", ascending = false): Promise<T[]> => {
  const out: T[] = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = await db.from(table).select("*").order(order, { ascending }).order("id", { ascending: true }).range(from, from + page - 1);
    if (error) throw error;
    out.push(...((data as T[]) || []));
    if (!data || data.length < page) break;
  }
  return out;
};

const KEY = {
  clients: ["crm", "crm_clients"], jobs: ["crm", "crm_jobs"], candidates: ["crm", "crm_candidates"],
  applications: ["crm", "crm_applications"], interviews: ["crm", "crm_interviews"], documents: ["crm", "crm_documents"],
  followups: ["crm", "crm_followups"], tasks: ["crm", "crm_tasks"],
};
// Refetch every 30 s too, so a second computer with the CRM open sees changes made elsewhere.
const opts = { staleTime: 15_000, refetchOnWindowFocus: true, refetchInterval: 30_000 };

export const useClients = () => useQuery({ queryKey: KEY.clients, queryFn: () => fetchAll<Client>("crm_clients", "name", true), ...opts });
export const useJobs = () => useQuery({ queryKey: KEY.jobs, queryFn: () => fetchAll<Job>("crm_jobs"), ...opts });
export const useCandidates = () => useQuery({ queryKey: KEY.candidates, queryFn: () => fetchAll<Candidate>("crm_candidates"), ...opts });
export const useApplications = () => useQuery({ queryKey: KEY.applications, queryFn: () => fetchAll<Application>("crm_applications", "updated_at"), ...opts });
export const useInterviews = () => useQuery({ queryKey: KEY.interviews, queryFn: () => fetchAll<Interview>("crm_interviews", "scheduled_at", true), ...opts });
export const useDocuments = () => useQuery({ queryKey: KEY.documents, queryFn: () => fetchAll<CrmDocument>("crm_documents", "created_at", true), ...opts });
export const useFollowups = () => useQuery({ queryKey: KEY.followups, queryFn: () => fetchAll<Followup>("crm_followups", "due_date", true), ...opts });
export const useTasks = () => useQuery({ queryKey: KEY.tasks, queryFn: () => fetchAll<Task>("crm_tasks", "due_date", true), ...opts });

export const useActivities = (filter: { candidate_id?: string; job_id?: string; client_id?: string }) => {
  const [col, val] = Object.entries(filter).find(([, v]) => v) ?? ["", ""];
  return useQuery({
    queryKey: ["crm", "crm_activities", col, val],
    enabled: !!val,
    queryFn: async () => {
      const { data, error } = await db.from("crm_activities").select("*").eq(col, val).order("created_at", { ascending: false }).limit(200);
      if (error) throw error;
      return (data as Activity[]) || [];
    },
  });
};

/** Everything at once plus id lookups, for screens that join across tables. */
export const useCrm = () => {
  const clients = useClients();
  const jobs = useJobs();
  const candidates = useCandidates();
  const applications = useApplications();
  const interviews = useInterviews();
  const documents = useDocuments();
  const followups = useFollowups();
  const tasks = useTasks();
  const all = [clients, jobs, candidates, applications, interviews, documents, followups, tasks];
  const loading = all.some((q) => q.isLoading);
  const error = all.find((q) => q.error)?.error as Error | undefined;

  const maps = useMemo(() => {
    const byId = <T extends { id: string }>(rows?: T[]) => new Map((rows || []).map((r) => [r.id, r]));
    return {
      client: byId(clients.data), job: byId(jobs.data), candidate: byId(candidates.data), application: byId(applications.data),
    };
  }, [clients.data, jobs.data, candidates.data, applications.data]);

  return {
    loading, error,
    clients: clients.data || [], jobs: jobs.data || [], candidates: candidates.data || [], applications: applications.data || [],
    interviews: interviews.data || [], documents: documents.data || [], followups: followups.data || [], tasks: tasks.data || [],
    ...maps,
  };
};

export const useRefresh = () => {
  const qc = useQueryClient();
  return (...tables: (CrmTable | "all")[]) => {
    if (tables.includes("all") || !tables.length) return qc.invalidateQueries({ queryKey: ["crm"] });
    return Promise.all(tables.map((t) => qc.invalidateQueries({ queryKey: ["crm", t] })));
  };
};

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

const currentUser = async () => (await supabase.auth.getUser()).data.user;

export const insertRow = async <T,>(table: CrmTable, row: Record<string, unknown>): Promise<T> => {
  const { data, error } = await db.from(table).insert(row).select().single();
  if (error) throw error;
  return data as T;
};

export const updateRow = async <T,>(table: CrmTable, id: string, patch: Record<string, unknown>): Promise<T> => {
  const { data, error } = await db.from(table).update(patch).eq("id", id).select().single();
  if (error) throw error;
  return data as T;
};

export const deleteRow = async (table: CrmTable, id: string) => {
  const { error } = await db.from(table).delete().eq("id", id);
  if (error) throw error;
};

export const logEvent = async (e: { candidate_id?: string | null; job_id?: string | null; client_id?: string | null; application_id?: string | null; kind: string; content: string }) => {
  const user = await currentUser();
  await db.from("crm_activities").insert({ ...e, created_by: user?.id ?? null, created_by_email: user?.email ?? null });
};

/** Step 2: attach candidates to a requirement. Returns how many were newly added. */
export const addCandidatesToJob = async (job: Job, candidateIds: string[], candidates: Map<string, Candidate>) => {
  const user = await currentUser();
  const rows = candidateIds.map((candidate_id) => ({ job_id: job.id, candidate_id, stage: "Sourced", created_by: user?.id ?? null }));
  const { data, error } = await db.from("crm_applications").upsert(rows, { onConflict: "job_id,candidate_id", ignoreDuplicates: true }).select();
  if (error) throw error;
  const added = (data as Application[]) || [];
  const toProcess = added.map((a) => candidates.get(a.candidate_id)).filter((c): c is Candidate => !!c && ["New", "Contacted", "Interested"].includes(c.status));
  if (toProcess.length) await db.from("crm_candidates").update({ status: "In Process" }).in("id", toProcess.map((c) => c.id));
  await Promise.all(added.map((a) => logEvent({ candidate_id: a.candidate_id, job_id: job.id, application_id: a.id, kind: "stage", content: `Added to requirement "${job.title}"` })));
  return added.length;
};

export interface StageResult { app: Application; notes: string[] }

/**
 * Moves an application to a new stage and runs the process automation:
 * Documents -> creates the document checklist; Joined -> schedules follow-ups,
 * marks the candidate Placed and the requirement Filled once all openings are filled.
 */
export const moveStage = async (
  app: Application,
  stage: string,
  ctx: { job?: Job; candidate?: Candidate; applications: Application[]; documents: CrmDocument[] },
  extra: Partial<Application> = {},
): Promise<StageResult> => {
  const notes: string[] = [];
  // A new stage starts with no result unless one is given.
  const patch: Record<string, unknown> = { stage, ...(stage !== app.stage && !("outcome" in extra) ? { outcome: null } : {}), ...extra };
  if (stage === "Client Interview" && !app.cv_sent_at) patch.cv_sent_at = new Date().toISOString();
  if (stage === "Joined" && !app.joined_on && !extra.joined_on) patch.joined_on = app.joining_date || todayISO();
  if (stage === "Offer" && !app.offer_status && !extra.offer_status) patch.offer_status = "Draft";

  const updated = await updateRow<Application>("crm_applications", app.id, patch);
  const jobTitle = ctx.job?.title ?? "requirement";
  await logEvent({ candidate_id: app.candidate_id, job_id: app.job_id, application_id: app.id, kind: "stage", content: `${jobTitle}: ${app.stage} → ${stage}` });

  if (stage === "Documents") {
    const have = new Set(ctx.documents.filter((d) => d.candidate_id === app.candidate_id).map((d) => d.doc_type));
    const missing = DEFAULT_DOCS.filter((d) => !have.has(d));
    if (missing.length) {
      await db.from("crm_documents").insert(missing.map((doc_type) => ({ candidate_id: app.candidate_id, doc_type })));
      notes.push(`Document checklist created (${missing.length} items)`);
    }
  }

  if (stage === "Joined") {
    const joined = (updated.joined_on as string) || todayISO();
    const { data: existing } = await db.from("crm_followups").select("id").eq("application_id", app.id).limit(1);
    if (!existing?.length) {
      await db.from("crm_followups").insert(FOLLOWUP_PLAN.map((p) => ({ application_id: app.id, title: p.title, due_date: addDays(joined, p.days) })));
      notes.push("Follow-ups scheduled for day 1, 7, 30 and 90");
    }
    if (ctx.candidate && ctx.candidate.status !== "Placed") {
      await db.from("crm_candidates").update({ status: "Placed" }).eq("id", app.candidate_id);
    }
    if (ctx.job) {
      const joinedCount = ctx.applications.filter((a) => a.job_id === app.job_id && (a.stage === "Joined" || a.id === app.id)).length;
      if (joinedCount >= ctx.job.openings && ctx.job.status === "Open") {
        await db.from("crm_jobs").update({ status: "Filled" }).eq("id", ctx.job.id);
        notes.push(`All ${ctx.job.openings} opening(s) filled: requirement marked Filled`);
      }
    }
  } else if (ctx.candidate && ACTIVE_STAGES.includes(stage) && ["New", "Contacted", "Interested"].includes(ctx.candidate.status)) {
    await db.from("crm_candidates").update({ status: "In Process" }).eq("id", app.candidate_id);
  }

  return { app: updated, notes };
};

/**
 * Records the result of the current stage. Results like "Passed – trial pending" or "Trial passed"
 * also move the candidate to the next stage. Returns the stage the candidate ends up in.
 */
export const setOutcome = async (
  app: Application,
  outcome: string | null,
  ctx: { job?: Job; candidate?: Candidate; applications: Application[]; documents: CrmDocument[] },
): Promise<string> => {
  const jobTitle = ctx.job?.title ?? "requirement";
  await updateRow("crm_applications", app.id, { outcome });
  await logEvent({ candidate_id: app.candidate_id, job_id: app.job_id, application_id: app.id, kind: "stage", content: `${jobTitle}: ${app.stage} result → ${outcome ?? "cleared"}` });
  const move = outcome ? OUTCOME_MOVES[`${app.stage}|${outcome}`] : undefined;
  if (!move) return app.stage;
  const [next, nextOutcome] = move;
  await moveStage({ ...app, outcome }, next, ctx, { outcome: nextOutcome, ...(next === "Rejected" ? { rejection_reason: outcome } : {}) });
  return next;
};

// ---------------------------------------------------------------------------
// Google Forms
// ---------------------------------------------------------------------------

const squashKey = (s?: string | null) => (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const extraOf = (c: Candidate) => (c.extra as Record<string, unknown> | null) ?? {};

/** Title of the Google Form a candidate came from (set by the form-intake function). */
export const formOf = (c: Candidate) => String(extraOf(c)["Google Form"] ?? "") || null;

export const sheetIdFromLink = (s?: string | null) => (s || "").match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/)?.[1] ?? null;
const gidFromLink = (s?: string | null) => (s || "").match(/[#&?]gid=(\d+)/)?.[1] ?? "";

/** The position a form applicant chose ("Which position are you applying for?"), if any. */
export const positionAnswerOf = (c: Candidate) => {
  const fromExtra = Object.entries(extraOf(c)).find(([h]) => !h.startsWith("_") && /position|post|vacanc|role|apply|applying/i.test(h))?.[1];
  return String(c.job_role || fromExtra || "");
};

const STOP = new Set(["the", "and", "for", "of", "in", "at", "a", "an", "job", "post", "position", "vacancy"]);
const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/)
  .filter((w) => w && !STOP.has(w)).map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w))
  .map((w) => (w === "commi" || w === "commie" ? "commis" : w));

/** How well a form answer like "Commis 1" matches a requirement title like "Commie 1 - continental" (0 = no match). */
export const positionScore = (answer: string, title: string) => {
  const strip = (s: string) => s.replace(/\([^)]*\)/g, " ");
  const a = squashKey(strip(answer)) || squashKey(answer), t = squashKey(strip(title)) || squashKey(title);
  if (!a || !t) return 0;
  if (a === t || squashKey(answer) === squashKey(title)) return 100;
  const ta = new Set(tokens(strip(answer))), tt = tokens(strip(title));
  const overlap = tt.filter((w) => ta.has(w)).length;
  const contains = t.includes(a) || a.includes(t);
  if (!overlap && !contains) return 0;
  // Extra words in the title count slightly against it, so "Restaurant Manager" picks
  // "Restaurant Manager (RM)" over "Assistant Restaurant Manager (ARM)".
  return Math.max(1, overlap * 10 + (contains ? 5 : 0) - (tt.length - overlap) * 2);
};

/** A vacancy's form links: one per line (response-spreadsheet link or form title). */
export const intakeKeys = (k?: string | null) => String(k ?? "").split(/\n+/).map((x) => x.trim()).filter(Boolean);
/** Spreadsheet link that identifies exactly one form's responses (title alone can be shared by different forms). */
export const sheetLinkOf = (c: Candidate) => {
  const id = String(extraOf(c)._sheet_id ?? "");
  const gid = String(extraOf(c)._sheet_gid ?? "");
  return id ? `https://docs.google.com/spreadsheets/d/${id}/edit${gid ? `#gid=${gid}` : ""}` : null;
};

/** Does any of a requirement's links (form title, or response-spreadsheet URL with optional #gid=) match this form response? */
export const intakeMatches = (key: string | null | undefined, c: Candidate) => intakeKeys(key).some((k) => intakeKeyMatches(k, c));
const intakeKeyMatches = (key: string, c: Candidate) => {
  if (!key || c.source !== "Google Form") return false;
  const id = sheetIdFromLink(key);
  if (id) {
    if (String(extraOf(c)._sheet_id ?? "") !== id) return false;
    const gid = gidFromLink(key);
    const cg = String(extraOf(c)._sheet_gid ?? "");
    return !gid || !cg || cg === gid;
  }
  return squashKey(key) !== "" && squashKey(key) === squashKey(formOf(c));
};

/**
 * Which requirement a form applicant belongs to. When one form serves several
 * requirements, the position they chose in the form decides.
 */
export const routeFormApplicant = (c: Candidate, jobs: Job[]) => {
  const linked = jobs.filter((j) => intakeMatches(j.intake_key, c));
  const answer = positionAnswerOf(c);
  // Even with one linked vacancy, someone who clearly chose a different position is not added to it.
  if (linked.length <= 1) return linked[0] && (!answer.trim() || positionScore(answer, linked[0].title) > 0) ? linked[0] : null;
  const best = linked.map((j) => ({ j, s: positionScore(answer, j.title) })).sort((p, q) => q.s - p.s)[0];
  return best && best.s > 0 ? best.j : null;
};

/** Every Google Form that has sent responses, with counts and the requirements it is linked to. */
export const listForms = (candidates: Candidate[], jobs: Job[]) => {
  const m = new Map<string, { title: string; count: number; latest: string; sample: Candidate }>();
  candidates.forEach((c) => {
    const t = c.source === "Google Form" ? formOf(c) : null;
    if (!t) return;
    const k = squashKey(t) + "|" + String(extraOf(c)._sheet_id ?? "") + "|" + String(extraOf(c)._sheet_gid ?? "");
    const cur = m.get(k);
    if (!cur) m.set(k, { title: t, count: 1, latest: c.created_at, sample: c });
    else { cur.count++; if (c.created_at > cur.latest) cur.latest = c.created_at; }
  });
  return [...m.values()]
    .map((f) => ({ title: f.title, count: f.count, latest: f.latest, link: sheetLinkOf(f.sample), jobs: jobs.filter((j) => intakeMatches(j.intake_key, f.sample)) }))
    .sort((p, q) => q.latest.localeCompare(p.latest));
};

/**
 * Links a Google Form (by title or response-spreadsheet link) to a requirement, or unlinks that
 * requirement with jobId = null. A form may be linked to several requirements (one form for
 * several positions). People who already applied are added now, routed by the position they chose.
 */
export const linkFormToJob = async (formKey: string, jobId: string | null, ctx: { jobs: Job[]; candidates: Candidate[]; candidateMap: Map<string, Candidate> }, unlinkJobId?: string, opts: { replace?: boolean } = {}) => {
  const key = formKey.trim();
  if (!jobId) {
    // Unlink just this form from the vacancy; its other forms stay linked.
    const j = ctx.jobs.find((x) => x.id === unlinkJobId);
    if (unlinkJobId) {
      const rest = intakeKeys(j?.intake_key).filter((k) => k !== key && !(sheetIdFromLink(k) && sheetIdFromLink(k) === sheetIdFromLink(key)));
      await db.from("crm_jobs").update({ intake_key: rest.length ? rest.join("\n") : null }).eq("id", unlinkJobId);
    }
    return 0;
  }
  const job = ctx.jobs.find((j) => j.id === jobId);
  if (!job) return 0;
  // Linking adds this form to the vacancy's forms (a vacancy can collect from several forms); "replace" switches.
  const current = opts.replace ? [] : intakeKeys(job.intake_key);
  const merged = current.includes(key) ? current : [...current, key];
  const value = merged.join("\n");
  await db.from("crm_jobs").update({ intake_key: value }).eq("id", jobId);
  const jobsAfter = ctx.jobs.map((j) => (j.id === jobId ? { ...j, intake_key: value } : j));
  // Only people from the form just linked, routed by the position they chose.
  const applicants = ctx.candidates.filter((c) => intakeKeyMatches(key, c) && routeFormApplicant(c, jobsAfter)?.id === jobId).map((c) => c.id);
  if (!applicants.length) return 0;
  await logEvent({ job_id: jobId, kind: "note", content: `Linked to Google Form "${key}"` });
  return addCandidatesToJob(job, applicants, ctx.candidateMap);
};

// ---------------------------------------------------------------------------
// Documents (private bucket)
// ---------------------------------------------------------------------------

export const uploadDocument = async (doc: CrmDocument, file: File) => {
  if (file.size > 10 * 1024 * 1024) throw new Error("File must be under 10 MB");
  const ext = file.name.split(".").pop()?.toLowerCase() || "bin";
  const path = `${doc.candidate_id}/${doc.doc_type.replace(/[^a-zA-Z0-9]+/g, "_")}_${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from("crm-docs").upload(path, file, { upsert: false });
  if (error) throw error;
  if (doc.file_path) await supabase.storage.from("crm-docs").remove([doc.file_path]);
  return updateRow<CrmDocument>("crm_documents", doc.id, { file_path: path, status: doc.status === "Pending" ? "Received" : doc.status });
};

export const openDocument = async (path: string) => {
  const { data, error } = await supabase.storage.from("crm-docs").createSignedUrl(path, 300);
  if (error) throw error;
  window.open(data.signedUrl, "_blank", "noopener,noreferrer");
};

/** Uploads a CV into the private bucket and returns a long-lived signed link. */
export const uploadPrivateCv = async (candidateId: string, file: File) => {
  if (file.size > 10 * 1024 * 1024) throw new Error("File must be under 10 MB");
  const ext = file.name.split(".").pop()?.toLowerCase() || "pdf";
  const path = `${candidateId}/CV_${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from("crm-docs").upload(path, file);
  if (error) throw error;
  return `crm-docs:${path}`;
};

/** CVs are either public URLs (website uploads) or "crm-docs:<path>" for private uploads. */
export const openCv = async (cv: string) => {
  if (cv.startsWith("crm-docs:")) return openDocument(cv.slice("crm-docs:".length));
  window.open(cv, "_blank", "noopener,noreferrer");
};
