import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Link } from "react-router-dom";
import { ClipboardList, Link2, Unlink, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { formatDateTime } from "@/lib/crm";
import { type Job, intakeKeys, intakeMatches, linkFormToJob, listForms, routeFormApplicant, sheetIdFromLink, useCrm } from "@/lib/hr/model";
import { Card, NativeSelect, Pill, useAction } from "./ui";

const useLinker = () => {
  const crm = useCrm();
  const run = useAction();
  const { toast } = useToast();
  return async (formKey: string, jobId: string | null, unlinkJobId?: string, replace = false) => {
    const n = await run(() => linkFormToJob(formKey, jobId, { jobs: crm.jobs, candidates: crm.candidates, candidateMap: crm.candidate }, unlinkJobId, { replace }), {
      refresh: ["crm_jobs", "crm_applications", "crm_candidates"],
    });
    if (n === undefined) return;
    const job = jobId ? crm.job.get(jobId) : null;
    toast({
      title: job ? `Form linked to ${job.title}` : "Form unlinked",
      description: job ? (n ? `${n} existing applicant(s) added to the pipeline. New responses will go there automatically.` : "New responses will go into this requirement automatically.") : undefined,
    });
  };
};

const jobLabel = (j: Job, clientName?: string) => [j.title, j.location, clientName].filter(Boolean).join(" · ");

/** Google Form leads page: every form that has sent responses, linked to one or more vacancies. */
export const FormsTable = () => {
  const crm = useCrm();
  const link = useLinker();
  const forms = listForms(crm.candidates, crm.jobs);
  const openJobs = crm.jobs.filter((j) => j.status === "Open" || j.status === "On Hold");

  return (
    <Card title="Your Google Forms" icon={ClipboardList}>
      <p className="text-sm text-muted-foreground mb-4">
        Each form appears here after its first response. <strong>A different form for each vacancy?</strong> Don't link it here: open that requirement (Step 1) and paste the form's response spreadsheet link in its <em>Google Form</em> box. Use the dropdown below only when <strong>this same form</strong> collects applicants for several positions; each applicant then goes to the vacancy matching the position they chose.
      </p>
      {forms.length === 0 ? (
        <p className="text-sm rounded-lg bg-muted/50 p-4">No forms have sent responses yet. Finish the one-time setup below (run <strong>setup</strong> in Apps Script) and your forms will be listed here.</p>
      ) : (
        <div className="divide-y border rounded-lg">
          {forms.map((f) => {
            const key = f.link || f.title;
            return (
              <div key={f.title + f.latest} className="px-4 py-3 space-y-2">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex-1 min-w-[200px]">
                    <p className="font-medium">{f.title}</p>
                    <p className="text-xs text-muted-foreground">{f.count} response(s) · latest {formatDateTime(f.latest)}</p>
                  </div>
                  {f.jobs.length ? <Pill tone="bg-emerald-50 text-emerald-700 border-emerald-200"><Link2 className="w-3 h-3 mr-1" />{f.jobs.length} vacanc{f.jobs.length === 1 ? "y" : "ies"}</Pill>
                    : <Pill tone="bg-amber-50 text-amber-800 border-amber-200">Not linked</Pill>}
                  <div className="w-72 max-w-full">
                    <NativeSelect value="" onChange={(v) => v && link(key, v)} placeholder={f.jobs.length ? "+ Same form also used for…" : "Link this form to vacancy…"}
                      options={openJobs.filter((j) => !f.jobs.includes(j)).map((j) => ({ value: j.id, label: jobLabel(j, j.client_id ? crm.client.get(j.client_id)?.name : undefined) }))} />
                  </div>
                </div>
                {f.jobs.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {f.jobs.map((j) => {
                      const n = crm.candidates.filter((c) => routeFormApplicant(c, crm.jobs)?.id === j.id).length;
                      return (
                        <span key={j.id} className="inline-flex items-center gap-1.5 rounded-full border bg-card pl-3 pr-1 py-1 text-xs">
                          <Link to={`/hr/requirements/${j.id}`} className="font-medium hover:text-primary">{j.title}</Link>
                          <span className="text-muted-foreground">{n}</span>
                          <button className="rounded-full p-0.5 hover:bg-muted" onClick={() => link(key, null, j.id)} aria-label={`Unlink ${j.title}`}><X className="w-3 h-3" /></button>
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
};

const ago = (iso?: string | null) => {
  if (!iso) return null;
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : formatDateTime(iso);
};

/** Sync health of one linked spreadsheet. */
const SheetStatus = ({ sheetId }: { sheetId: string }) => {
  const status = useQuery({
    queryKey: ["crm", "crm_settings", "sheet_status", sheetId],
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data } = await supabase.from("crm_settings").select("value").eq("key", `sheet_status:${sheetId}`).maybeSingle();
      try { return data?.value ? (JSON.parse(data.value) as { checked_at?: string; last_received?: string; error?: string | null; rows?: number }) : null; } catch { return null; }
    },
  });
  if (status.data?.error) return <p className="text-xs text-rose-700">⚠ {status.data.error}</p>;
  if (status.data?.checked_at) return <p className="text-xs text-emerald-700">✓ Syncing · checked {ago(status.data.checked_at)}{status.data.rows != null ? ` · ${status.data.rows} row(s)` : ""}</p>;
  return <p className="text-xs text-amber-700">Waiting for the first sync (up to 5 min). <Link to="/hr/google-forms" className="underline">Setup steps</Link></p>;
};

/** Requirement page: the Google Form(s) this vacancy collects applicants from. A vacancy can have several. */
export const RequirementFormCard = ({ job }: { job: Job }) => {
  const crm = useCrm();
  const link = useLinker();
  const [manual, setManual] = useState("");
  const keys = intakeKeys(job.intake_key);
  const titleOf = (k: string) => {
    const c = crm.candidates.find((x) => intakeMatches(k, x));
    return (c ? String(((c.extra as Record<string, unknown> | null) || {})["Google Form"] ?? "") : "") || (sheetIdFromLink(k) ? "Response spreadsheet" : k);
  };
  const sheetOf = (k: string) => sheetIdFromLink(k) || String(((crm.candidates.find((c) => intakeMatches(k, c))?.extra as Record<string, unknown> | null) || {})._sheet_id ?? "") || null;
  const routed = keys.length ? crm.applications.filter((x) => { const c = crm.candidate.get(x.candidate_id); return x.job_id === job.id && !!c && intakeMatches(job.intake_key, c); }).length : 0;
  const shared = crm.jobs.filter((j) => j.id !== job.id && intakeKeys(j.intake_key).some((k) => keys.some((m) => m === k || (sheetIdFromLink(m) && sheetIdFromLink(m) === sheetIdFromLink(k)))));

  const value = manual.trim();
  const looksLikeForm = /docs\.google\.com\/forms\//.test(value);
  const already = keys.includes(value);

  return (
    <Card title="Google Form" icon={ClipboardList}>
      <div className="space-y-3">
        {keys.length ? (
          <>
            <p className="text-sm">Applicants from {keys.length === 1 ? "this form are" : `these ${keys.length} forms are`} added to this vacancy automatically{shared.length ? ", sorted by the position they chose" : ""}.</p>
            <div className="space-y-2">
              {keys.map((k) => {
                const sid = sheetOf(k);
                return (
                  <div key={k} className="rounded-md border p-2.5 flex items-start gap-2 min-w-0">
                    <div className="flex-1 min-w-0">
                      {sheetIdFromLink(k)
                        ? <a href={k} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-primary hover:underline break-words">{titleOf(k)}</a>
                        : <p className="text-sm font-medium break-words">"{k}"</p>}
                      {sid && <SheetStatus sheetId={sid} />}
                    </div>
                    <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0 text-muted-foreground hover:text-rose-700" title="Unlink this form" aria-label="Unlink this form" onClick={() => link(k, null, job.id)}><Unlink className="w-3.5 h-3.5" /></Button>
                  </div>
                );
              })}
            </div>
            {shared.length > 0 && (
              <p className="text-xs rounded-md bg-sky-50 border border-sky-200 text-sky-900 p-2">Also used for {shared.map((j) => j.title).join(", ")}.</p>
            )}
            <p className="text-xs text-muted-foreground">{routed} applicant(s) from these forms on this vacancy.</p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Paste the link of this vacancy's <strong>response spreadsheet</strong> (in the form: Responses → View in Sheets, then copy the address). Applicants will appear here automatically.</p>
        )}
        <div className="space-y-2">
          {keys.length > 0 && <p className="text-xs font-medium">Add another form's response spreadsheet:</p>}
          <div className="flex gap-2">
            <Input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…" className="h-9" />
            <Button size="sm" disabled={!value || looksLikeForm || already} onClick={async () => { await link(value, job.id); setManual(""); }}>{keys.length ? "Add" : "Link"}</Button>
          </div>
          {looksLikeForm && <p className="text-xs text-rose-700">That is the form link. Please paste the <strong>response spreadsheet</strong> link (Responses → View in Sheets).</p>}
          <p className="text-xs text-muted-foreground">Existing applicants are added only if the position they chose matches this vacancy.</p>
          {!keys.length && <Link to="/hr/google-forms" className="text-xs text-primary">First time? Set up the sync once</Link>}
        </div>
      </div>
    </Card>
  );
};
