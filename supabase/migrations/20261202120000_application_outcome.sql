-- Result of the current stage (e.g. "Passed - trial pending"), shown next to the stage.
alter table public.crm_applications add column if not exists outcome text;
-- Stage list now follows the agency's flow: no "CV Sent to Client" stage, "Screening" is "Pre-screening".
update public.crm_applications set stage = 'Shortlisted' where stage = 'CV Sent to Client';
update public.crm_applications set stage = 'Pre-screening' where stage = 'Screening';
