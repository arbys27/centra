create extension if not exists pgcrypto with schema extensions;

create type public.profile_role as enum ('admin', 'staff');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null,
  role public.profile_role not null default 'staff',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.students (
  id uuid primary key default gen_random_uuid(),
  student_number text not null unique,
  full_name text not null,
  program text not null,
  year_section text not null,
  is_blacklisted boolean not null default false,
  blacklist_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint blacklist_reason_required check (
    not is_blacklisted or nullif(trim(blacklist_reason), '') is not null
  )
);

create table public.attendance_logs (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null unique references public.students (id) on delete restrict,
  student_number text not null,
  full_name text not null,
  program text not null,
  year_section text not null,
  time_in timestamptz not null default now(),
  logged_by uuid references public.profiles (id) on delete set null
);

create index attendance_logs_section_time_idx
  on public.attendance_logs (year_section, time_in desc);
create index attendance_logs_program_time_idx
  on public.attendance_logs (program, time_in desc);

create table public.blacklist_history (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id) on delete cascade,
  reason text not null,
  action text not null check (action in ('blacklisted', 'cleared')),
  changed_by uuid references public.profiles (id) on delete set null,
  changed_at timestamptz not null default now()
);

create table public.app_settings (
  id boolean primary key default true check (id),
  event_name text not null default 'Paskosiyahan 2026',
  event_date date,
  pdf_header_asset_url text,
  pdf_footer_asset_url text,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);

insert into public.app_settings (id) values (true) on conflict (id) do nothing;

alter table public.profiles enable row level security;
alter table public.students enable row level security;
alter table public.attendance_logs enable row level security;
alter table public.blacklist_history enable row level security;
alter table public.app_settings enable row level security;

create or replace function public.is_active_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.is_active
  );
$$;

create or replace function public.is_active_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin' and p.is_active
  );
$$;

revoke all on function public.is_active_staff() from public, anon;
revoke all on function public.is_active_admin() from public, anon;
grant execute on function public.is_active_staff(), public.is_active_admin() to authenticated;

create policy "Users can view their own profile"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()));

create policy "Admins can manage profiles"
  on public.profiles for all to authenticated
  using ((select public.is_active_admin()))
  with check ((select public.is_active_admin()));

create policy "Active staff and admins can view students"
  on public.students for select to authenticated
  using ((select public.is_active_staff()));

create policy "Admins can manage students"
  on public.students for all to authenticated
  using ((select public.is_active_admin()))
  with check ((select public.is_active_admin()));

create policy "Active staff can view attendance board"
  on public.attendance_logs for select to authenticated
  using ((select public.is_active_staff()));

create policy "Admins can view blacklist history"
  on public.blacklist_history for select to authenticated
  using ((select public.is_active_admin()));

create policy "Admins can manage blacklist history"
  on public.blacklist_history for all to authenticated
  using ((select public.is_active_admin()))
  with check ((select public.is_active_admin()));

create policy "Active staff can view event settings"
  on public.app_settings for select to authenticated
  using ((select public.is_active_staff()));

create policy "Admins can manage event settings"
  on public.app_settings for all to authenticated
  using ((select public.is_active_admin()))
  with check ((select public.is_active_admin()));

grant select on public.attendance_logs to authenticated;
grant select on public.students to authenticated;
grant select on public.profiles, public.blacklist_history, public.app_settings to authenticated;
grant insert, update, delete on public.students, public.profiles,
  public.blacklist_history, public.app_settings to authenticated;

create or replace function public.set_student_blacklist(
  p_student_id uuid,
  p_is_blacklisted boolean,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_student public.students%rowtype;
  clean_reason text := nullif(trim(p_reason), '');
begin
  if not public.is_active_admin() then
    raise exception 'An active admin account is required to manage the blacklist.';
  end if;

  if p_is_blacklisted and clean_reason is null then
    raise exception 'A reason is required when blacklisting a student.';
  end if;

  select s.* into current_student
  from public.students s
  where s.id = p_student_id
  for update;

  if not found then
    raise exception 'Student record was not found.';
  end if;

  if current_student.is_blacklisted = p_is_blacklisted
    and (not p_is_blacklisted or current_student.blacklist_reason = clean_reason) then
    return;
  end if;

  update public.students
  set is_blacklisted = p_is_blacklisted,
      blacklist_reason = case when p_is_blacklisted then clean_reason else null end,
      updated_at = now()
  where id = p_student_id;

  insert into public.blacklist_history (student_id, reason, action, changed_by)
  values (
    p_student_id,
    coalesce(clean_reason, current_student.blacklist_reason, 'Cleared'),
    case when p_is_blacklisted then 'blacklisted' else 'cleared' end,
    (select auth.uid())
  );
end;
$$;

revoke all on function public.set_student_blacklist(uuid, boolean, text) from public, anon;
grant execute on function public.set_student_blacklist(uuid, boolean, text) to authenticated;

create or replace function public.log_gate_attendance(p_student_number text)
returns table (
  status text,
  student_number text,
  full_name text,
  program text,
  year_section text,
  time_in timestamptz,
  reason text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  student_row public.students%rowtype;
  inserted_time timestamptz;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in with an active registration staff account to check in students.';
  end if;

  if not public.is_active_staff() then
    raise exception 'This account is not authorized to check in students.';
  end if;

  if nullif(trim(p_student_number), '') is null then
    raise exception 'Student number is required.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(trim(p_student_number), 0));

  select s.* into student_row
  from public.students s
  where s.student_number = trim(p_student_number);

  if not found then
    return query select 'not_found', null::text, null::text, null::text, null::text, null::timestamptz, null::text;
    return;
  end if;

  if student_row.is_blacklisted then
    return query select 'blocked', student_row.student_number, student_row.full_name,
      student_row.program, student_row.year_section, null::timestamptz,
      coalesce(student_row.blacklist_reason, 'Student is not cleared for entry.');
    return;
  end if;

  insert into public.attendance_logs (
    student_id, student_number, full_name, program, year_section, logged_by
  ) values (
    student_row.id, student_row.student_number, student_row.full_name,
    student_row.program, student_row.year_section, (select auth.uid())
  )
  on conflict (student_id) do nothing
  returning attendance_logs.time_in into inserted_time;

  if inserted_time is null then
    return query select 'duplicate', student_row.student_number, student_row.full_name,
      student_row.program, student_row.year_section, null::timestamptz, null::text;
    return;
  end if;

  return query select 'success', student_row.student_number, student_row.full_name,
    student_row.program, student_row.year_section, inserted_time, null::text;
end;
$$;

revoke all on function public.log_gate_attendance(text) from public, anon;
grant execute on function public.log_gate_attendance(text) to authenticated;

create or replace function public.register_and_log_gate_attendance(
  p_student_number text,
  p_full_name text,
  p_program text,
  p_year_section text
)
returns table (
  status text,
  student_number text,
  full_name text,
  program text,
  year_section text,
  time_in timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_number text := nullif(trim(p_student_number), '');
  clean_name text := nullif(trim(p_full_name), '');
  student_row public.students%rowtype;
  inserted_time timestamptz;
  valid_sections text[];
begin
  if (select auth.uid()) is null or not public.is_active_staff() then
    raise exception 'An active registration staff account is required to add and check in a student.';
  end if;

  if clean_number is null or length(clean_number) > 50 then
    raise exception 'Enter a valid student number (up to 50 characters).';
  end if;

  if clean_name is null or length(clean_name) > 200 then
    raise exception 'Enter a valid full name (up to 200 characters).';
  end if;

  case p_program
    when 'BEED' then valid_sections := array['1-1', '2-1', '3-1', '4-1'];
    when 'BSBA' then valid_sections := array['4-1', '4-2'];
    when 'BSBA-HRM' then valid_sections := array['1-1', '1-2', '2-1', '2-2', '3-1', '3-2', '4-1', '4-2'];
    when 'BSCPE' then valid_sections := array['1-1', '1-2', '1-3', '2-1', '2-2', '2-3', '3-1', '4-1'];
    when 'BSEDEN' then valid_sections := array['1-1', '1-2', '2-1', '3-1', '4-1'];
    when 'BSEDSS' then valid_sections := array['1-1', '3-1', '4-1'];
    when 'BSIE' then valid_sections := array['1-1', '2-1', '3-1', '4-1'];
    when 'BSIT' then valid_sections := array['1-1', '1-2', '1-3', '2-1', '2-2', '2-3', '3-1', '3-2', '4-1'];
    when 'BSPSYCH' then valid_sections := array['1-1', '1-2', '2-1', '2-2', '3-1', '3-2', '4-1'];
    when 'DCPET' then valid_sections := array['1-1', '2-1', '3-1', '1-3', '2-3'];
    when 'DIT' then valid_sections := array['1-1', '2-1', '3-1', '1-3', '2-3'];
    else raise exception 'Choose a valid program.';
  end case;

  if p_year_section is null or not (p_year_section = any(valid_sections)) then
    raise exception 'Choose a valid year-section block for the selected program.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(clean_number, 0));

  select s.* into student_row
  from public.students s
  where s.student_number = clean_number
  for update;

  if found then
    return query select 'already_exists', student_row.student_number, student_row.full_name,
      student_row.program, student_row.year_section, null::timestamptz;
    return;
  end if;

  insert into public.students (student_number, full_name, program, year_section)
  values (clean_number, clean_name, p_program, p_year_section)
  on conflict do nothing
  returning * into student_row;

  if not found then
    return query select 'already_exists', clean_number, clean_name, p_program,
      p_year_section, null::timestamptz;
    return;
  end if;

  insert into public.attendance_logs (
    student_id, student_number, full_name, program, year_section, logged_by
  ) values (
    student_row.id, student_row.student_number, student_row.full_name,
    student_row.program, student_row.year_section, (select auth.uid())
  )
  returning attendance_logs.time_in into inserted_time;

  return query select 'success', student_row.student_number, student_row.full_name,
    student_row.program, student_row.year_section, inserted_time;
end;
$$;

revoke all on function public.register_and_log_gate_attendance(text, text, text, text) from public, anon;
grant execute on function public.register_and_log_gate_attendance(text, text, text, text) to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'attendance_logs'
  ) then
    alter publication supabase_realtime add table public.attendance_logs;
  end if;
end;
$$;
