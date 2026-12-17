-- Permanently removes all attendance records and student records.
-- Blacklist history for deleted students is removed by its foreign-key cascade.
-- User accounts and profiles are not changed.
-- Run this only when you are ready to clear test or prior-event check-ins.

begin;

delete from public.attendance_logs;
delete from public.students;

select
  (select count(*) from public.attendance_logs) as remaining_attendance_records,
  (select count(*) from public.students) as remaining_student_records;

commit;
