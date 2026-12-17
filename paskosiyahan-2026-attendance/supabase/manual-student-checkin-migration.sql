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
