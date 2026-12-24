insert into auth.users values
  ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');

-- Utilisateur A crée ses données.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
insert into public.projects (id, title, source_type) values ('10000000-0000-0000-0000-000000000000', 'A', 'file');
insert into storage.objects values ('clips', '00000000-0000-0000-0000-00000000000a/x.mp4');

-- Utilisateur B ne voit rien et ne peut rien rattacher au projet de A.
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$
declare n int;
begin
  select count(*) into n from public.projects;
  assert n = 0, 'B voit les projets de A';
  select count(*) into n from storage.objects;
  assert n = 0, 'B voit les fichiers de A';

  update public.projects set title = 'volé';
  get diagnostics n = row_count;
  assert n = 0, 'B modifie le projet de A';

  begin
    insert into public.clips (project_id, start_s, end_s, title)
    values ('10000000-0000-0000-0000-000000000000', 0, 1, 'intrus');
    raise exception 'B rattache un clip au projet de A';
  exception when foreign_key_violation then null;
  end;

  begin
    insert into public.projects (user_id, title, source_type)
    values ('00000000-0000-0000-0000-00000000000a', 'faux', 'file');
    raise exception 'B écrit au nom de A';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into storage.objects values ('clips', '00000000-0000-0000-0000-00000000000a/y.mp4');
    raise exception 'B écrit dans le dossier de A';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Un visiteur anonyme n'a aucun droit.
set role anon;
do $$
begin
  perform 1 from public.projects;
  raise exception 'anon lit projects';
exception when insufficient_privilege then null;
end $$;
