-- Artemis database. Every table is closed to signed-out visitors, and every
-- policy also requires a confirmed email address.

create type public.app_role as enum ('student', 'teacher', 'admin');

-- People -------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  display_name text not null default '' check (char_length(display_name) <= 80),
  wants_teacher boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.user_roles (
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.app_role not null,
  primary key (user_id, role)
);

create table public.admin_emails (email text primary key);

create table public.app_config (key text primary key, value text not null);

-- Catalogue and question bank ----------------------------------------------
create table public.subjects (
  id text primary key,
  board text not null check (board in ('cambridge', 'edexcel')),
  level text not null check (level in ('igcse', 'as-a')),
  name text not null,
  codes jsonb not null default '[]',
  offered text not null default '',
  family text not null,
  papers_url text
);

create table public.topics (
  id text primary key,
  family text not null,
  name text not null,
  position int not null default 0
);

create table public.questions (
  id text primary key default gen_random_uuid()::text,
  family text not null,
  topic_id text references public.topics (id) on delete set null,
  levels text[] not null default '{igcse}',
  type text not null check (type in ('mcq', 'numeric', 'written')),
  difficulty int not null default 2 check (difficulty between 1 and 3),
  marks int not null check (marks between 1 and 40),
  stem text not null check (char_length(stem) <= 6000),
  options jsonb,
  answer jsonb not null default '{}',
  mark_scheme jsonb not null default '[]',
  steps jsonb not null default '[]',
  book_ref text,
  owner_id uuid references auth.users (id) on delete cascade,
  is_public boolean not null default false,
  created_at timestamptz not null default now()
);
create index questions_family_idx on public.questions (family, topic_id);
create index questions_owner_idx on public.questions (owner_id);

create table public.question_variants (
  id text primary key default gen_random_uuid()::text,
  question_id text not null references public.questions (id) on delete cascade,
  kind text not null check (kind in ('wording', 'numbers', 'context')),
  position int not null default 0,
  stem text not null check (char_length(stem) <= 6000),
  options jsonb,
  answer jsonb not null default '{}',
  mark_scheme jsonb not null default '[]',
  steps jsonb not null default '[]'
);
create index question_variants_question_idx on public.question_variants (question_id);

-- Ready-made practice papers. Items hold the questions, answers and steps.
create table public.papers (
  id text primary key,
  family text not null,
  levels text[] not null,
  number int not null,
  letter text not null default 'A',
  title text not null check (char_length(title) <= 160),
  duration_min int not null check (duration_min between 1 and 600),
  total_marks int not null check (total_marks > 0),
  instructions text not null default '',
  boundaries jsonb not null default '[]',
  topics jsonb not null default '[]',
  items jsonb not null default '[]',
  created_at timestamptz not null default now()
);
create index papers_family_idx on public.papers (family, number);

-- Private library ----------------------------------------------------------
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(title) <= 200),
  kind text not null default 'qp' check (kind in ('qp', 'ms', 'insert', 'notes', 'other')),
  subject_id text references public.subjects (id) on delete set null,
  year int check (year between 1980 and 2100),
  series text,
  paper text,
  topic text,
  path text not null,
  size_bytes bigint not null default 0,
  pages int,
  pair_id uuid references public.documents (id) on delete set null,
  created_at timestamptz not null default now()
);
create index documents_owner_idx on public.documents (owner_id, subject_id, year);

create table public.document_questions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents (id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  number int not null,
  regions jsonb not null default '[]',
  ms_regions jsonb not null default '[]',
  topic text,
  done boolean not null default false
);
create index document_questions_doc_idx on public.document_questions (document_id);

-- Exams, classes and marking -----------------------------------------------
create table public.exams (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 160),
  family text not null,
  level text not null default 'igcse',
  duration_min int not null default 45 check (duration_min between 1 and 600),
  instructions text not null default '',
  boundaries jsonb not null default '[]',
  created_at timestamptz not null default now()
);
create index exams_owner_idx on public.exams (owner_id);

-- What a student sees. The answers live in exam_keys, which they cannot read.
create table public.exam_items (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams (id) on delete cascade,
  position int not null,
  type text not null check (type in ('mcq', 'numeric', 'written')),
  marks int not null check (marks between 1 and 40),
  stem text not null,
  options jsonb
);
create index exam_items_exam_idx on public.exam_items (exam_id, position);

create table public.exam_keys (
  item_id uuid primary key references public.exam_items (id) on delete cascade,
  answer jsonb not null default '{}',
  mark_scheme jsonb not null default '[]',
  steps jsonb not null default '[]',
  question_id text
);

create or replace function public.new_join_code() returns text
language sql volatile set search_path = '' as $$
  select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + (get_byte(b, i) % 31), 1), '')
  from (select decode(replace(gen_random_uuid()::text, '-', ''), 'hex') as b) s,
       generate_series(8, 14) as i
$$;

create table public.classes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  family text,
  join_code text not null unique default public.new_join_code(),
  created_at timestamptz not null default now()
);

create table public.class_members (
  class_id uuid not null references public.classes (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (class_id, user_id)
);
create index class_members_user_idx on public.class_members (user_id);

create table public.assignments (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade,
  exam_id uuid not null references public.exams (id) on delete cascade,
  opens_at timestamptz not null default now(),
  due_at timestamptz,
  timed boolean not null default true,
  created_at timestamptz not null default now()
);
create index assignments_class_idx on public.assignments (class_id);
create index assignments_exam_idx on public.assignments (exam_id);

create table public.attempts (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams (id) on delete cascade,
  assignment_id uuid references public.assignments (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'in_progress' check (status in ('in_progress', 'submitted', 'returned')),
  answers jsonb not null default '{}',
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  late boolean not null default false,
  total numeric,
  max_marks int not null default 0,
  feedback text not null default ''
);
create index attempts_user_idx on public.attempts (user_id);
create unique index attempts_one_per_assignment on public.attempts (assignment_id, user_id) where assignment_id is not null;

create table public.attempt_marks (
  attempt_id uuid not null references public.attempts (id) on delete cascade,
  item_id uuid not null references public.exam_items (id) on delete cascade,
  awarded numeric not null default 0 check (awarded >= 0),
  points jsonb not null default '[]',
  comment text not null default '',
  source text not null default 'teacher' check (source in ('auto', 'teacher', 'ai')),
  ai_suggestion jsonb,
  primary key (attempt_id, item_id)
);

-- Student tools ------------------------------------------------------------
create table public.practice_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  question_id text not null references public.questions (id) on delete cascade,
  topic_id text,
  family text not null,
  awarded numeric not null check (awarded >= 0),
  marks int not null check (marks > 0),
  created_at timestamptz not null default now()
);
create index practice_log_user_idx on public.practice_log (user_id, created_at desc);

create table public.bookmarks (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  question_id text not null references public.questions (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, question_id)
);

-- A user's own textbook pages for a topic. Students also see their teacher's.
create table public.book_refs (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  topic_id text not null references public.topics (id) on delete cascade,
  book text not null check (char_length(book) between 1 and 200),
  pages text not null default '' check (char_length(pages) <= 60),
  primary key (user_id, topic_id)
);

-- Helper checks (run with owner rights so policies never recurse) -----------
create or replace function public.is_verified() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null)
$$;

create or replace function public.has_role(p_role public.app_role) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_verified()
     and exists (select 1 from public.user_roles r where r.user_id = auth.uid() and r.role = p_role)
$$;

create or replace function public.owns_class(p_class uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.classes c where c.id = p_class and c.owner_id = auth.uid())
$$;

create or replace function public.in_class(p_class uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.class_members m where m.class_id = p_class and m.user_id = auth.uid())
$$;

create or replace function public.owns_exam(p_exam uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.exams e where e.id = p_exam and e.owner_id = auth.uid())
$$;

create or replace function public.assigned_exam(p_exam uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.assignments a
    join public.class_members m on m.class_id = a.class_id
    where a.exam_id = p_exam and m.user_id = auth.uid() and a.opens_at <= now())
$$;

create or replace function public.teaches_student(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.classes c join public.class_members m on m.class_id = c.id
    where c.owner_id = auth.uid() and m.user_id = p_user)
$$;

create or replace function public.is_my_teacher(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.classes c join public.class_members m on m.class_id = c.id
    where c.owner_id = p_user and m.user_id = auth.uid())
$$;

create or replace function public.marks_attempt(p_attempt uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.attempts t
    join public.assignments a on a.id = t.assignment_id
    join public.classes c on c.id = a.class_id
    where t.id = p_attempt and c.owner_id = auth.uid())
$$;

create or replace function public.marks_attempt_path(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return public.marks_attempt(split_part(p_name, '/', 2)::uuid);
exception when others then
  return false;
end $$;

create or replace function public.own_attempt(p_attempt uuid, p_status text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.attempts t
    where t.id = p_attempt and t.user_id = auth.uid() and t.status = p_status)
$$;

create or replace function public.own_open_attempt_path(p_name text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return public.own_attempt(split_part(p_name, '/', 2)::uuid, 'in_progress');
exception when others then
  return false;
end $$;

create or replace function public.returned_item(p_item uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.attempts t join public.exam_items i on i.exam_id = t.exam_id
    where i.id = p_item and t.user_id = auth.uid() and t.status = 'returned')
$$;

create or replace function public.item_in_attempt(p_item uuid, p_attempt uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.attempts t join public.exam_items i on i.exam_id = t.exam_id
    where i.id = p_item and t.id = p_attempt)
$$;

create or replace function public.sees_question(p_question text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.questions q where q.id = p_question and (q.is_public or q.owner_id = auth.uid()))
$$;

create or replace function public.owns_question(p_question text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.questions q where q.id = p_question and q.owner_id = auth.uid())
$$;

-- New accounts -------------------------------------------------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, display_name, wants_teacher)
  values (new.id, coalesce(new.email, ''),
          left(coalesce(new.raw_user_meta_data ->> 'display_name', ''), 80),
          coalesce(new.raw_user_meta_data ->> 'wants_teacher', '') = 'true');
  insert into public.user_roles (user_id, role) values (new.id, 'student');
  if exists (select 1 from public.admin_emails a where lower(a.email) = lower(new.email)) then
    insert into public.user_roles (user_id, role) values (new.id, 'teacher'), (new.id, 'admin');
  end if;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

create or replace function public.handle_user_email() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set email = coalesce(new.email, '') where id = new.id;
  return new;
end $$;

create trigger on_auth_user_email after update of email on auth.users
for each row execute function public.handle_user_email();

-- Actions ------------------------------------------------------------------
create or replace function public.set_teacher(p_user uuid, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_role('admin') then raise exception 'Only an admin can do this.'; end if;
  if p_on then
    insert into public.user_roles (user_id, role) values (p_user, 'teacher') on conflict do nothing;
  else
    delete from public.user_roles where user_id = p_user and role = 'teacher';
  end if;
  update public.profiles set wants_teacher = false where id = p_user;
end $$;

create or replace function public.join_class(p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_class uuid;
begin
  if not public.is_verified() then raise exception 'Confirm your email first.'; end if;
  select id into v_class from public.classes where join_code = upper(trim(p_code));
  if v_class is null then raise exception 'No class has that code.'; end if;
  insert into public.class_members (class_id, user_id) values (v_class, auth.uid()) on conflict do nothing;
  return v_class;
end $$;

create or replace function public.start_attempt(p_exam uuid, p_assignment uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_max int;
begin
  if not public.is_verified() then raise exception 'Confirm your email first.'; end if;
  select coalesce(sum(marks), 0) into v_max from public.exam_items where exam_id = p_exam;
  if v_max = 0 then raise exception 'This exam has no questions.'; end if;
  if p_assignment is null then
    if not public.owns_exam(p_exam) then raise exception 'You cannot open this exam.'; end if;
    select id into v_id from public.attempts
      where exam_id = p_exam and user_id = auth.uid() and assignment_id is null and status = 'in_progress' limit 1;
  else
    if not exists (
      select 1 from public.assignments a join public.class_members m on m.class_id = a.class_id
      where a.id = p_assignment and a.exam_id = p_exam and m.user_id = auth.uid() and a.opens_at <= now())
    then raise exception 'This exam is not open for you.'; end if;
    select id into v_id from public.attempts where assignment_id = p_assignment and user_id = auth.uid();
  end if;
  if v_id is null then
    insert into public.attempts (exam_id, assignment_id, user_id, max_marks)
    values (p_exam, p_assignment, auth.uid(), v_max) returning id into v_id;
  end if;
  return v_id;
end $$;

create or replace function public.parse_number(p_text text) returns numeric
language plpgsql immutable set search_path = '' as $$
declare v text; m text[];
begin
  v := lower(regexp_replace(coalesce(p_text, ''), '[\s,]', '', 'g'));
  v := replace(replace(v, '−', '-'), '×', 'x');
  v := regexp_replace(v, 'x10\^?\(?([-+]?\d+)\)?', 'e\1');
  m := regexp_match(v, '^[^\d.+-]*([-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d{1,3})?)(/(\d+\.?\d*))?');
  if m is null then return null; end if;
  if m[5] is not null then
    if m[5]::numeric = 0 then return null; end if;
    return m[1]::numeric / m[5]::numeric;
  end if;
  return m[1]::numeric;
exception when others then
  return null;
end $$;

create or replace function public.answer_is_right(p_type text, p_key jsonb, p_given text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare v numeric; t numeric;
begin
  if p_type = 'mcq' then return coalesce(upper(trim(p_given)) = upper(p_key ->> 'value'), false); end if;
  if p_type = 'numeric' then
    v := public.parse_number(p_given);
    if v is null then return false; end if;
    t := (p_key ->> 'value')::numeric;
    return abs(v - t) <= coalesce((p_key ->> 'tolerance')::numeric, 0) + 1e-9 * greatest(abs(t), 1e-30);
  end if;
  return false;
end $$;

create or replace function public.submit_attempt(p_attempt uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.attempts; v_limit timestamptz; v_left int;
begin
  select * into a from public.attempts where id = p_attempt and user_id = auth.uid() for update;
  if a.id is null then raise exception 'Attempt not found.'; end if;
  if not public.is_verified() then raise exception 'Confirm your email first.'; end if;
  if a.status <> 'in_progress' then return; end if;

  select least(
      case when s.timed then a.started_at + make_interval(mins => e.duration_min, secs => 30) end, s.due_at)
    into v_limit
  from public.exams e left join public.assignments s on s.id = a.assignment_id
  where e.id = a.exam_id;

  insert into public.attempt_marks (attempt_id, item_id, awarded, source)
  select a.id, i.id,
         case when public.answer_is_right(i.type, k.answer, a.answers -> (i.id::text) ->> 'value') then i.marks else 0 end,
         'auto'
  from public.exam_items i join public.exam_keys k on k.item_id = i.id
  where i.exam_id = a.exam_id and i.type in ('mcq', 'numeric')
  on conflict (attempt_id, item_id) do update set awarded = excluded.awarded, source = 'auto';

  select count(*) into v_left from public.exam_items where exam_id = a.exam_id and type = 'written';

  update public.attempts set
    submitted_at = now(),
    late = coalesce(now() > v_limit, false),
    status = case when v_left = 0 and a.assignment_id is null then 'returned' else 'submitted' end,
    total = (select coalesce(sum(awarded), 0) from public.attempt_marks where attempt_id = a.id)
  where id = a.id;
end $$;

create or replace function public.return_attempt(p_attempt uuid, p_feedback text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare a public.attempts;
begin
  select * into a from public.attempts where id = p_attempt for update;
  if a.id is null or a.status = 'in_progress' or not public.is_verified()
     or not (public.marks_attempt(p_attempt) or (a.assignment_id is null and a.user_id = auth.uid()))
  then raise exception 'You cannot return this work.'; end if;
  update public.attempts set status = 'returned', feedback = left(coalesce(p_feedback, ''), 4000),
    total = (select coalesce(sum(least(m.awarded, i.marks)), 0)
             from public.attempt_marks m join public.exam_items i on i.id = m.item_id where m.attempt_id = p_attempt)
  where id = p_attempt;
end $$;

create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  delete from auth.users where id = auth.uid();
end $$;

-- Row-level security -------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.admin_emails enable row level security;
alter table public.app_config enable row level security;
alter table public.subjects enable row level security;
alter table public.topics enable row level security;
alter table public.questions enable row level security;
alter table public.question_variants enable row level security;
alter table public.papers enable row level security;
alter table public.documents enable row level security;
alter table public.document_questions enable row level security;
alter table public.exams enable row level security;
alter table public.exam_items enable row level security;
alter table public.exam_keys enable row level security;
alter table public.classes enable row level security;
alter table public.class_members enable row level security;
alter table public.assignments enable row level security;
alter table public.attempts enable row level security;
alter table public.attempt_marks enable row level security;
alter table public.practice_log enable row level security;
alter table public.bookmarks enable row level security;
alter table public.book_refs enable row level security;

create policy "read own, own students, or all as admin" on public.profiles for select to authenticated
  using (public.is_verified() and (id = auth.uid() or public.has_role('admin') or public.teaches_student(id)));
create policy "edit own" on public.profiles for update to authenticated
  using (public.is_verified() and id = auth.uid()) with check (id = auth.uid());

create policy "read own or all as admin" on public.user_roles for select to authenticated
  using (public.is_verified() and (user_id = auth.uid() or public.has_role('admin')));

-- admin_emails has no policies on purpose: nobody can read it from the site.
create policy "admin reads" on public.app_config for select to authenticated using (public.has_role('admin'));

create policy "verified read" on public.subjects for select to authenticated using (public.is_verified());
create policy "admin writes" on public.subjects for all to authenticated
  using (public.has_role('admin')) with check (public.has_role('admin'));
create policy "verified read" on public.topics for select to authenticated using (public.is_verified());
create policy "admin writes" on public.topics for all to authenticated
  using (public.has_role('admin')) with check (public.has_role('admin'));

create policy "read public or own" on public.questions for select to authenticated
  using (public.is_verified() and (is_public or owner_id = auth.uid()));
create policy "add own" on public.questions for insert to authenticated
  with check (public.is_verified() and owner_id = auth.uid() and not is_public);
create policy "edit own" on public.questions for update to authenticated
  using (public.is_verified() and owner_id = auth.uid()) with check (owner_id = auth.uid() and not is_public);
create policy "delete own" on public.questions for delete to authenticated
  using (public.is_verified() and owner_id = auth.uid());
create policy "admin manages the public bank" on public.questions for all to authenticated
  using (public.has_role('admin') and owner_id is null) with check (public.has_role('admin') and owner_id is null);

create policy "read with question" on public.question_variants for select to authenticated
  using (public.is_verified() and public.sees_question(question_id));
create policy "manage own" on public.question_variants for all to authenticated
  using (public.is_verified() and public.owns_question(question_id))
  with check (public.is_verified() and public.owns_question(question_id));
create policy "admin manages" on public.question_variants for all to authenticated
  using (public.has_role('admin') and public.sees_question(question_id))
  with check (public.has_role('admin') and public.sees_question(question_id));

create policy "verified read" on public.papers for select to authenticated using (public.is_verified());
create policy "admin writes" on public.papers for all to authenticated
  using (public.has_role('admin')) with check (public.has_role('admin'));

create policy "owner only" on public.documents for all to authenticated
  using (public.is_verified() and owner_id = auth.uid())
  with check (public.is_verified() and owner_id = auth.uid());
create policy "owner only" on public.document_questions for all to authenticated
  using (public.is_verified() and owner_id = auth.uid())
  with check (public.is_verified() and owner_id = auth.uid()
    and exists (select 1 from public.documents d where d.id = document_id and d.owner_id = auth.uid()));

create policy "owner manages" on public.exams for all to authenticated
  using (public.is_verified() and owner_id = auth.uid())
  with check (public.is_verified() and owner_id = auth.uid());
create policy "assigned students read" on public.exams for select to authenticated
  using (public.is_verified() and public.assigned_exam(id));
create policy "owner manages" on public.exam_items for all to authenticated
  using (public.is_verified() and public.owns_exam(exam_id))
  with check (public.is_verified() and public.owns_exam(exam_id));
create policy "assigned students read" on public.exam_items for select to authenticated
  using (public.is_verified() and public.assigned_exam(exam_id));
create policy "owner manages" on public.exam_keys for all to authenticated
  using (public.is_verified() and exists (select 1 from public.exam_items i where i.id = item_id and public.owns_exam(i.exam_id)))
  with check (public.is_verified() and exists (select 1 from public.exam_items i where i.id = item_id and public.owns_exam(i.exam_id)));
create policy "student reads once returned" on public.exam_keys for select to authenticated
  using (public.is_verified() and public.returned_item(item_id));

create policy "owner manages" on public.classes for all to authenticated
  using (public.has_role('teacher') and owner_id = auth.uid())
  with check (public.has_role('teacher') and owner_id = auth.uid());
create policy "members read" on public.classes for select to authenticated
  using (public.is_verified() and public.in_class(id));
create policy "read own or own class" on public.class_members for select to authenticated
  using (public.is_verified() and (user_id = auth.uid() or public.owns_class(class_id)));
create policy "leave or remove" on public.class_members for delete to authenticated
  using (public.is_verified() and (user_id = auth.uid() or public.owns_class(class_id)));

create policy "teacher manages" on public.assignments for all to authenticated
  using (public.has_role('teacher') and public.owns_class(class_id))
  with check (public.has_role('teacher') and public.owns_class(class_id) and public.owns_exam(exam_id));
create policy "members read" on public.assignments for select to authenticated
  using (public.is_verified() and public.in_class(class_id));

create policy "read own or as marker" on public.attempts for select to authenticated
  using (public.is_verified() and (user_id = auth.uid() or public.marks_attempt(id)));
create policy "save own open answers" on public.attempts for update to authenticated
  using (public.is_verified() and user_id = auth.uid() and status = 'in_progress')
  with check (user_id = auth.uid() and status = 'in_progress');

create policy "marker manages" on public.attempt_marks for all to authenticated
  using (public.is_verified() and public.marks_attempt(attempt_id))
  with check (public.is_verified() and public.marks_attempt(attempt_id) and public.item_in_attempt(item_id, attempt_id));
create policy "self-marking on own exams" on public.attempt_marks for all to authenticated
  using (public.is_verified() and exists (select 1 from public.attempts t
    where t.id = attempt_id and t.user_id = auth.uid() and t.assignment_id is null and t.status <> 'in_progress'))
  with check (public.is_verified() and public.item_in_attempt(item_id, attempt_id) and exists (select 1 from public.attempts t
    where t.id = attempt_id and t.user_id = auth.uid() and t.assignment_id is null and t.status <> 'in_progress'));
create policy "student reads once returned" on public.attempt_marks for select to authenticated
  using (public.is_verified() and public.own_attempt(attempt_id, 'returned'));

create policy "owner only" on public.practice_log for all to authenticated
  using (public.is_verified() and user_id = auth.uid()) with check (public.is_verified() and user_id = auth.uid());
create policy "owner only" on public.bookmarks for all to authenticated
  using (public.is_verified() and user_id = auth.uid()) with check (public.is_verified() and user_id = auth.uid());

create policy "owner manages" on public.book_refs for all to authenticated
  using (public.is_verified() and user_id = auth.uid()) with check (public.is_verified() and user_id = auth.uid());
create policy "students read their teacher's" on public.book_refs for select to authenticated
  using (public.is_verified() and public.is_my_teacher(user_id));

-- Grants -------------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke execute on all functions in schema public from public, anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke all on public.admin_emails from authenticated;
revoke insert, update, delete on public.app_config, public.user_roles from authenticated;
revoke insert, delete, update on public.profiles from authenticated;
grant update (display_name, wants_teacher) on public.profiles to authenticated;
revoke insert, delete, update on public.attempts from authenticated;
grant update (answers) on public.attempts to authenticated;
revoke insert, update on public.class_members from authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.handle_new_user(), public.handle_user_email() from authenticated;

-- Private file storage -----------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('library', 'library', false, 26214400, array['application/pdf']),
  ('answers', 'answers', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

create policy "library is private to its owner" on storage.objects for all to authenticated
  using (bucket_id = 'library' and public.is_verified() and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'library' and public.is_verified() and (storage.foldername(name))[1] = auth.uid()::text);
create policy "students read their answer files" on storage.objects for select to authenticated
  using (bucket_id = 'answers' and public.is_verified()
    and ((storage.foldername(name))[1] = auth.uid()::text or public.marks_attempt_path(name)));
create policy "students add answer files while the exam is open" on storage.objects for insert to authenticated
  with check (bucket_id = 'answers' and public.is_verified()
    and (storage.foldername(name))[1] = auth.uid()::text and public.own_open_attempt_path(name));
create policy "students remove their answer files while the exam is open" on storage.objects for delete to authenticated
  using (bucket_id = 'answers' and public.is_verified()
    and (storage.foldername(name))[1] = auth.uid()::text and public.own_open_attempt_path(name));
