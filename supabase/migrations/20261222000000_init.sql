-- Crilly Studio : schéma initial. Chaque ligne appartient à un utilisateur, RLS partout.

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null,
  source_type text not null check (source_type in ('file', 'youtube')),
  source_url text,
  file_name text,
  duration_s double precision check (duration_s > 0),
  created_at timestamptz not null default now(),
  unique (id, user_id)
);

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  user_id uuid not null default auth.uid(),
  step text not null,
  status text not null default 'pending' check (status in ('pending', 'running', 'done', 'error', 'cancelled')),
  progress real not null default 0 check (progress between 0 and 1),
  result jsonb,
  error jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, user_id) references public.projects (id, user_id) on delete cascade
);

create table public.transcripts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null unique,
  user_id uuid not null default auth.uid(),
  language text,
  model text not null,
  words jsonb not null default '[]',
  created_at timestamptz not null default now(),
  foreign key (project_id, user_id) references public.projects (id, user_id) on delete cascade
);

create table public.clips (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  user_id uuid not null default auth.uid(),
  start_s double precision not null check (start_s >= 0),
  end_s double precision not null,
  title text not null,
  description text,
  score smallint check (score between 0 and 100),
  reason text,
  settings jsonb not null default '{}',
  created_at timestamptz not null default now(),
  unique (id, user_id),
  check (end_s > start_s),
  foreign key (project_id, user_id) references public.projects (id, user_id) on delete cascade
);

create table public.renders (
  id uuid primary key default gen_random_uuid(),
  clip_id uuid not null,
  user_id uuid not null default auth.uid(),
  storage_path text not null unique,
  size_bytes bigint not null check (size_bytes > 0),
  width int not null,
  height int not null,
  duration_s double precision not null,
  created_at timestamptz not null default now(),
  -- Le fichier doit être rangé dans le dossier de son propriétaire.
  check (split_part(storage_path, '/', 1) = user_id::text),
  foreign key (clip_id, user_id) references public.clips (id, user_id) on delete cascade
);

create index on public.projects (user_id, created_at desc);
create index on public.jobs (project_id, user_id);
create index on public.jobs (user_id);
create index on public.transcripts (user_id);
create index on public.clips (project_id, user_id);
create index on public.clips (user_id);
create index on public.renders (clip_id, user_id);
create index on public.renders (user_id);

do $$
declare t text;
begin
  foreach t in array array['projects', 'jobs', 'transcripts', 'clips', 'renders'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format(
      'create policy owner_all on public.%I for all to authenticated
         using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
  end loop;
end $$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('clips', 'clips', false, 52428800, array['video/mp4']),
  ('audio', 'audio', false, 52428800, array['audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav', 'audio/webm']);

-- Chemin imposé : <user_id>/...
create policy crilly_owner_files on storage.objects for all to authenticated
  using (bucket_id in ('clips', 'audio') and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id in ('clips', 'audio') and (storage.foldername(name))[1] = (select auth.uid())::text);
