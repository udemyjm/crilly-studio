-- Reprise des analyses : une ligne par étape et par projet, options du projet conservées.
alter table public.projects add column options jsonb not null default '{}';
alter table public.jobs add constraint jobs_project_step unique (project_id, step);
alter table public.transcripts add column approximate boolean not null default false;
alter table public.clips add column position int not null default 0;
