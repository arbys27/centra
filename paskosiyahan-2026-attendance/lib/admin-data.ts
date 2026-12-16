import type { SupabaseClient } from "@supabase/supabase-js";
import { canonicalProgram, canonicalYearSection, yearSectionLabel } from "@/lib/academic-sections";

export type Student = {
  id: string;
  student_number: string;
  full_name: string;
  program: string;
  year_section: string;
  is_blacklisted: boolean;
  blacklist_reason: string | null;
  created_at: string;
  updated_at: string;
};

export type AttendanceLog = {
  id: string;
  student_id: string;
  student_number: string;
  full_name: string;
  program: string;
  year_section: string;
  time_in: string;
  logged_by: string | null;
};

const PAGE_SIZE = 1000;

export async function fetchAllStudents(client: SupabaseClient): Promise<Student[]> {
  const rows: Student[] = [];
  for (let start = 0; ; start += PAGE_SIZE) {
    const { data, error } = await client
      .from("students")
      .select("id, student_number, full_name, program, year_section, is_blacklisted, blacklist_reason, created_at, updated_at")
      .order("program")
      .order("year_section")
      .order("full_name")
      .range(start, start + PAGE_SIZE - 1);
    if (error) throw error;

    const batch = (data ?? []) as Student[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) return rows;
  }
}

export async function fetchAllAttendance(client: SupabaseClient): Promise<AttendanceLog[]> {
  const rows: AttendanceLog[] = [];
  for (let start = 0; ; start += PAGE_SIZE) {
    const { data, error } = await client
      .from("attendance_logs")
      .select("id, student_id, student_number, full_name, program, year_section, time_in, logged_by")
      .order("time_in", { ascending: false })
      .range(start, start + PAGE_SIZE - 1);
    if (error) throw error;

    const batch = (data ?? []) as AttendanceLog[];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) return rows;
  }
}

export function sectionName(row: Pick<Student, "program" | "year_section">): string {
  const program = canonicalProgram(row.program) ?? row.program.trim();
  const yearSection = canonicalYearSection(row.year_section) ?? row.year_section.trim();
  if (!yearSection) return program || "Unassigned section";
  const label = yearSectionLabel(yearSection);
  return label.toLocaleUpperCase().startsWith(program.toLocaleUpperCase())
    ? label
    : `${program} ${label}`;
}

export function normalizeHeader(value: string): string {
  return value.toLocaleLowerCase().replace(/[^a-z0-9]/g, "");
}

export function toCsvCell(value: string | number | null | undefined): string {
  const content = String(value ?? "");
  return `"${content.replace(/"/g, '""')}"`;
}
