"use client";

import Papa from "papaparse";
import Swal from "sweetalert2";
import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AttendancePdfRow } from "@/lib/attendance-pdf";
import { canonicalProgram, canonicalYearSection, isValidProgramSection, PROGRAM_OPTIONS, YEAR_SECTIONS_BY_PROGRAM, yearSectionLabel } from "@/lib/academic-sections";
import { fetchAllAttendance, fetchAllStudents, normalizeHeader, sectionName, toCsvCell, type AttendanceLog, type Student } from "@/lib/admin-data";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import LoadingIndicator from "@/components/loading-indicator";

type AdminSection = "students" | "blacklist" | "attendance";
type CsvRow = Record<string, string>;
type StudentDraft = { student_number: string; full_name: string; program: string; year_section: string };
type RejectedStudentRow = { rowNumber: number; row: CsvRow; reason: string };
type RejectedBlacklistRow = { rowNumber: number; row: CsvRow; reason: string };

const EMPTY_DRAFT: StudentDraft = { student_number: "", full_name: "", program: "", year_section: "" };

function csvRows(file: File): Promise<CsvRow[]> {
  return new Promise((resolve, reject) => {
    Papa.parse<CsvRow>(file, {
      header: true,
      skipEmptyLines: "greedy",
      transformHeader: (header) => header.trim(),
      complete: (result) => {
        const failures = result.errors.filter((issue) => issue.type !== "FieldMismatch");
        if (failures.length) {
          reject(new Error(failures[0].message));
          return;
        }
        resolve(result.data);
      },
      error: (error) => reject(error)
    });
  });
}

function csvValue(row: CsvRow, predicate: (normalized: string) => boolean): string {
  const entry = Object.entries(row).find(([header]) => predicate(normalizeHeader(header)));
  return entry?.[1]?.trim() ?? "";
}

function getStudentNumber(row: CsvRow): string {
  return csvValue(row, (header) => ["studentnumber", "studentno", "studentid", "idnumber"].includes(header));
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error) return error.message;
  if (typeof error !== "object" || error === null || !("message" in error)) return fallback;

  const message = error.message;
  if (typeof message !== "string" || !message.trim()) return fallback;

  const details = "details" in error && typeof error.details === "string" ? error.details.trim() : "";
  const hint = "hint" in error && typeof error.hint === "string" ? error.hint.trim() : "";
  return [message.trim(), details, hint].filter(Boolean).join(" ");
}

function normalizeImportedStudentNumber(value: string): string | null {
  const number = value.trim().toLocaleUpperCase();
  if (/^\d{4}-\d{5}-BN-\d$/.test(number)) return number;
  if (/^\d{9}BN\d$/.test(number)) {
    return `${number.slice(0, 4)}-${number.slice(4, 9)}-BN-${number.slice(-1)}`;
  }
  return null;
}

function getStudentName(row: CsvRow): string {
  return csvValue(row, (header) => header === "name" || header === "fullname" || header === "studentname"
    || header.startsWith("namelastname") || header.startsWith("studentnamelastname"));
}

function splitProgramSection(value: string): { program: string; year_section: string } {
  const parts = value.trim().split(/\s+/);
  for (let splitAt = parts.length - 1; splitAt > 0; splitAt -= 1) {
    const program = canonicalProgram(parts.slice(0, splitAt).join(" "));
    const yearSection = canonicalYearSection(parts.slice(splitAt).join(" "));
    if (program && yearSection) return { program, year_section: yearSection };
  }
  return { program: "", year_section: "" };
}

function getProgramAndSection(row: CsvRow): { program: string; year_section: string } {
  let program = csvValue(row, (header) =>
    ["program", "course", "degreeprogram"].includes(header)
    || header.endsWith("program")
    || header.endsWith("course")
  );
  let yearSection = csvValue(row, (header) =>
    ["yearsection", "section", "block", "yearandsection"].includes(header)
    || (header.includes("year") && header.includes("section"))
  );
  const combined = csvValue(row, (header) =>
    ["programyearsection", "programsection", "programyear", "courseyearsection"].includes(header)
    || ((header.includes("program") || header.includes("course"))
      && (header.includes("section") || header.includes("block")))
  );

  if ((!program || !yearSection) && combined) {
    const parsed = splitProgramSection(combined);
    program ||= parsed.program;
    yearSection ||= parsed.year_section;
  }

  if (program && (!yearSection || !canonicalYearSection(yearSection))) {
    const parsed = splitProgramSection(program);
    program = parsed.program || canonicalProgram(program) || "";
    if (!canonicalYearSection(yearSection)) yearSection = parsed.year_section || yearSection;
  }

  if (!program || !canonicalYearSection(yearSection)) {
    for (const value of Object.values(row)) {
      const parsed = splitProgramSection(value);
      if (parsed.program && parsed.year_section && isValidProgramSection(parsed.program, parsed.year_section)) {
        program ||= parsed.program;
        if (!canonicalYearSection(yearSection)) yearSection = parsed.year_section;
        break;
      }
    }
  }

  return {
    program: canonicalProgram(program) ?? "",
    year_section: canonicalYearSection(yearSection) ?? ""
  };
}

function saveCsv(filename: string, rows: string[][]) {
  const contents = rows.map((row) => row.map(toCsvCell).join(",")).join("\r\n");
  const blobUrl = URL.createObjectURL(new Blob([contents], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = blobUrl;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
}

function downloadStudentTemplate() {
  saveCsv("paskosiyahan-student-masterlist-template.csv", [
    ["Student Number", "Name (Last Name, First Name, M.I.)", "Program Year-Section"]
  ]);
}

function downloadBlacklistTemplate() {
  saveCsv("paskosiyahan-blacklist-template.csv", [
    ["Student Number", "Reason"]
  ]);
}

export default function AdminWorkspace({ initialSection }: { initialSection: AdminSection }) {
  if (initialSection === "students") return <StudentsManager />;
  if (initialSection === "blacklist") return <BlacklistManager />;
  return <AttendanceManager />;
}

function StudentsManager() {
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const csvInput = useRef<HTMLInputElement>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState<StudentDraft>(EMPTY_DRAFT);
  const [editing, setEditing] = useState<Student | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [importValidCount, setImportValidCount] = useState<number | null>(null);
  const [rejectedRows, setRejectedRows] = useState<RejectedStudentRow[]>([]);

  const loadStudents = useCallback(async () => {
    if (!supabase) {
      setErrorMessage("Supabase is not configured. Check .env.local.");
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      setStudents(await fetchAllStudents(supabase));
      setErrorMessage("");
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Could not load students.");
    } finally {
      setIsLoading(false);
    }
  }, [supabase]);

  useEffect(() => { void loadStudents(); }, [loadStudents]);

  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return students.filter((student) => !query || [
      student.student_number, student.full_name, student.program, student.year_section
    ].some((value) => value.toLocaleLowerCase().includes(query)));
  }, [search, students]);
  const selectedProgram = canonicalProgram(draft.program);
  const availableSections = selectedProgram ? YEAR_SECTIONS_BY_PROGRAM[selectedProgram] : [];

  function startCreate() {
    setEditing(null);
    setDraft(EMPTY_DRAFT);
    setShowForm(true);
  }

  function startEdit(student: Student) {
    setEditing(student);
    setDraft({
      student_number: student.student_number,
      full_name: student.full_name,
      program: canonicalProgram(student.program) ?? "",
      year_section: canonicalYearSection(student.year_section) ?? ""
    });
    setShowForm(true);
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || isSaving) return;
    const record = {
      student_number: draft.student_number.trim(),
      full_name: draft.full_name.trim(),
      program: draft.program.trim(),
      year_section: draft.year_section.trim()
    };
    if (Object.values(record).some((value) => !value)) {
      setErrorMessage("Student number, name, program, and year-section are required.");
      return;
    }
    if (!isValidProgramSection(record.program, record.year_section)) {
      setErrorMessage("Choose a valid year-section block for the selected program.");
      return;
    }

    setIsSaving(true);
    setErrorMessage("");
    try {
      const { error } = editing
        ? await supabase.from("students").update({ ...record, updated_at: new Date().toISOString() }).eq("id", editing.id)
        : await supabase.from("students").insert(record);
      if (error) throw error;

      setShowForm(false);
      await loadStudents();
      await Swal.fire({ icon: "success", title: editing ? "Student updated" : "Student added", timer: 2000, showConfirmButton: false });
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Could not save this student.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !supabase) return;
    setIsSaving(true);
    setErrorMessage("");
    setNotice("");
    setImportValidCount(null);
    setRejectedRows([]);
    try {
      const rows = await csvRows(file);
      const imported = new Map<string, StudentDraft>();
      const seenNumbers = new Set<string>();
      const rejected: RejectedStudentRow[] = [];
      rows.forEach((row, index) => {
        const originalNumber = getStudentNumber(row);
        const student_number = normalizeImportedStudentNumber(originalNumber);
        const full_name = getStudentName(row);
        const { program, year_section } = getProgramAndSection(row);
        const reasons: string[] = [];
        if (!student_number) reasons.push("Invalid student number format; expected 0000-00000-BN-0.");
        if (!full_name) reasons.push("Missing student name.");
        if (!program) reasons.push("Missing or unrecognized program.");
        if (!year_section) reasons.push("Missing or unrecognized year-section.");
        else if (program && !isValidProgramSection(program, year_section)) {
          reasons.push("Year-section is not valid for the selected program.");
        }

        if (student_number && seenNumbers.has(student_number)) {
          reasons.push("Duplicate student number in this CSV.");
        }

        if (!student_number || reasons.length) {
          rejected.push({ rowNumber: index + 2, row, reason: reasons.join(" ") });
          return;
        }
        seenNumbers.add(student_number);
        imported.set(student_number, { student_number, full_name, program, year_section });
      });

      if (!rows.length) throw new Error("The CSV file contains no student rows.");
      if (!imported.size) {
        setImportValidCount(0);
        setRejectedRows(rejected);
        setNotice("Import finished with no valid rows.");
        await Swal.fire({
          icon: "warning",
          title: "No valid student rows",
          text: `0 valid rows; ${rejected.length} rejected. Download the rejected rows to review the problems.`,
          confirmButtonText: "Close"
        });
        return;
      }

      const current = new Map((await fetchAllStudents(supabase)).map((student) => [student.student_number, student]));
      const records = [...imported.values()].map((record) => {
        const existing = current.get(record.student_number);
        return {
          ...record,
          is_blacklisted: existing?.is_blacklisted ?? false,
          blacklist_reason: existing?.blacklist_reason ?? null
        };
      });

      let upserted = 0;
      for (let start = 0; start < records.length; start += 200) {
        const { error } = await supabase.from("students").upsert(records.slice(start, start + 200), {
          onConflict: "student_number"
        });
        if (error) throw error;
        upserted += Math.min(200, records.length - start);
      }

      await loadStudents();
      setImportValidCount(upserted);
      setRejectedRows(rejected);
      setNotice("Student CSV import complete.");
      await Swal.fire({
        icon: rejected.length ? "warning" : "success",
        title: "Masterlist import complete",
        text: `${upserted} valid row(s) imported or updated; ${rejected.length} rejected.`,
        timer: rejected.length ? undefined : 2000,
        showConfirmButton: rejected.length > 0
      });
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "CSV import failed.");
    } finally {
      setIsSaving(false);
    }
  }

  function exportStudents() {
    saveCsv("paskosiyahan-students.csv", [
      ["Student Number", "Name", "Program", "Year-Section", "Blacklisted", "Blacklist Reason"],
      ...filtered.map((student) => [
        student.student_number, student.full_name, canonicalProgram(student.program) ?? student.program, yearSectionLabel(canonicalYearSection(student.year_section) ?? student.year_section),
        student.is_blacklisted ? "Yes" : "No", student.blacklist_reason ?? ""
      ])
    ]);
  }

  function downloadRejectedRows() {
    if (!rejectedRows.length) return;
    const sourceHeaders = [...new Set(rejectedRows.flatMap(({ row }) => Object.keys(row)))];
    saveCsv("paskosiyahan-rejected-student-rows.csv", [
      [...sourceHeaders, "CSV Row", "Rejection Reason"],
      ...rejectedRows.map(({ row, rowNumber, reason }) => [
        ...sourceHeaders.map((header) => row[header] ?? ""),
        String(rowNumber),
        reason
      ])
    ]);
  }

  async function liftBlacklist(student: Student) {
    if (!supabase || isSaving) return;

    const confirmation = await Swal.fire({
      icon: "warning",
      title: "Lift blacklist?",
      text: `Allow ${student.full_name} to check in at the gate again?`,
      showCancelButton: true,
      confirmButtonText: "Lift blacklist",
      cancelButtonText: "Keep blocked"
    });
    if (!confirmation.isConfirmed) return;

    setIsSaving(true);
    setErrorMessage("");
    try {
      const { error } = await supabase.rpc("set_student_blacklist", {
        p_student_id: student.id,
        p_is_blacklisted: false,
        p_reason: null
      });
      if (error) throw error;

      await loadStudents();
      await Swal.fire({ icon: "success", title: "Blacklist lifted", timer: 2000, showConfirmButton: false });
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Could not lift this blacklist.");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="admin-content">
      <div className="admin-page-heading">
        <div><div className="eyebrow">MASTERLIST</div><h1>Students</h1><p>Add, update, import, and export registered students.</p></div>
        <div className="admin-heading-actions">
          <input ref={csvInput} className="visually-hidden" type="file" accept=".csv,text/csv" onChange={handleImport} />
          <button className="btn btn-outline btn-sm" type="button" onClick={() => csvInput.current?.click()} disabled={isSaving}>
            {isSaving ? <LoadingIndicator label="Importing" compact /> : "Import CSV"}
          </button>
          <button className="btn btn-outline btn-sm" type="button" onClick={downloadStudentTemplate}>Download CSV template</button>
          <button className="btn btn-outline btn-sm" type="button" onClick={exportStudents}>Export CSV</button>
          <button className="btn btn-primary btn-sm" type="button" onClick={startCreate}>Add student</button>
        </div>
      </div>

      {errorMessage && <div className="alert alert-error board-alert" role="alert">{errorMessage}</div>}
      {notice && (
        <div className="alert alert-success admin-notice" role="status">
          <span>{notice}{importValidCount !== null ? ` Valid: ${importValidCount} · Rejected: ${rejectedRows.length}.` : ""}</span>
          {rejectedRows.length > 0 && (
            <button className="btn btn-outline btn-xs" type="button" onClick={downloadRejectedRows}>
              Download rejected rows CSV
            </button>
          )}
        </div>
      )}

      {showForm && (
        <form className="admin-card student-editor" onSubmit={handleSave}>
          <div className="admin-card-heading"><div><div className="eyebrow">{editing ? "EDIT RECORD" : "NEW RECORD"}</div><h2>{editing ? "Update student" : "Add student"}</h2></div>
            <button type="button" className="text-button" onClick={() => setShowForm(false)}>Cancel</button>
          </div>
          <div className="student-form-grid">
            <FormField label="Student number" value={draft.student_number} onChange={(value) => setDraft({ ...draft, student_number: value })} required disabled={Boolean(editing)} />
            <FormField label="Full name" value={draft.full_name} onChange={(value) => setDraft({ ...draft, full_name: value })} required />
            <SelectField
              label="Program"
              value={draft.program}
              onChange={(value) => setDraft({ ...draft, program: value, year_section: "" })}
              options={PROGRAM_OPTIONS.map((program) => ({ value: program, label: program }))}
              placeholder="Select program"
            />
            <SelectField
              label="Year-section"
              value={draft.year_section}
              onChange={(value) => setDraft({ ...draft, year_section: value })}
              options={availableSections.map((yearSection) => ({ value: yearSection, label: yearSectionLabel(yearSection) }))}
              placeholder={draft.program ? "Select block" : "Choose a program first"}
              disabled={!draft.program}
            />
          </div>
          <button className="btn btn-primary btn-sm" type="submit" disabled={isSaving}>
            {isSaving ? <LoadingIndicator label="Saving" compact /> : "Save student"}
          </button>
        </form>
      )}

      <section className="admin-card">
        <div className="list-toolbar">
          <input className="form-control admin-search" type="search" placeholder="Search name, student number, program, or section…" value={search} onChange={(event) => setSearch(event.target.value)} />
          <span className="muted-copy">          {isLoading ? <LoadingIndicator label="Loading students…" compact /> : `${filtered.length} of ${students.length} students`}</span>
        </div>
        <div className="table-responsive">
          <table className="table admin-table">
            <thead><tr><th>Student Number</th><th>Name</th><th>Program</th><th>Year-Section</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {isLoading && <tr><td className="table-loading" colSpan={6}><LoadingIndicator label="Loading student masterlist…" /></td></tr>}
              {filtered.map((student) => (
                <tr key={student.id}>
                  <td className="student-number-cell">{student.student_number}</td><td>{student.full_name}</td><td>{canonicalProgram(student.program) ?? student.program}</td><td>{yearSectionLabel(canonicalYearSection(student.year_section) ?? student.year_section)}</td>
                  <td><span className={`badge ${student.is_blacklisted ? "badge-red" : "badge-green"}`}>{student.is_blacklisted ? "Blacklisted" : "Cleared"}</span></td>
                  <td>
                    <div className="admin-heading-actions">
                      <button className="btn btn-outline btn-xs" type="button" onClick={() => startEdit(student)}>Edit</button>
                      {student.is_blacklisted && (
                        <button className="btn btn-outline btn-xs" type="button" onClick={() => void liftBlacklist(student)} disabled={isSaving}>
                          {isSaving ? <LoadingIndicator label="Lifting" compact /> : "Lift blacklist"}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {!isLoading && !filtered.length && <tr><td className="table-empty" colSpan={6}>No matching students found.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
      <p className="admin-help">Masterlist CSV uses <strong>Student Number</strong> in <strong>0000-00000-BN-0</strong> format, <strong>Name (Last Name, First Name, M.I.)</strong>, and <strong>Program Year-Section</strong> columns. Compact student numbers without hyphens are also normalized. Invalid rows are excluded and can be downloaded with rejection reasons. Use the template button for the exact headers. Section 3 blocks are marked Ladderized.</p>
    </div>
  );
}

function FormField({
  label, value, onChange, required, disabled, placeholder
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
}) {
  return <label className="form-field">{label}<input className="form-control" value={value} onChange={(event) => onChange(event.target.value)} required={required} disabled={disabled} placeholder={placeholder} /></label>;
}

function SelectField({
  label, value, onChange, options, placeholder, disabled
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  placeholder: string;
  disabled?: boolean;
}) {
  return (
    <label className="form-field">{label}
      <select className="form-select" value={value} onChange={(event) => onChange(event.target.value)} required disabled={disabled}>
        <option value="" disabled>{placeholder}</option>
        {options.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
      </select>
    </label>
  );
}

function BlacklistManager() {
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const csvInput = useRef<HTMLInputElement>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [search, setSearch] = useState("");
  const [showBlacklisted, setShowBlacklisted] = useState(true);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [importedCount, setImportedCount] = useState<number | null>(null);
  const [rejectedRows, setRejectedRows] = useState<RejectedBlacklistRow[]>([]);

  const loadStudents = useCallback(async () => {
    if (!supabase) {
      setErrorMessage("Supabase is not configured. Check .env.local.");
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      setStudents(await fetchAllStudents(supabase));
      setErrorMessage("");
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Could not load blacklist records.");
    } finally {
      setIsLoading(false);
    }
  }, [supabase]);

  useEffect(() => { void loadStudents(); }, [loadStudents]);

  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return students.filter((student) => student.is_blacklisted === showBlacklisted)
      .filter((student) => !query || [
        student.student_number, student.full_name, student.program, student.year_section, student.blacklist_reason ?? ""
      ].some((value) => value.toLocaleLowerCase().includes(query)));
  }, [search, showBlacklisted, students]);

  async function changeBlacklist(student: Student, blacklisted: boolean, reason: string | null) {
    if (!supabase) return;
    const { error } = await supabase.rpc("set_student_blacklist", {
      p_student_id: student.id,
      p_is_blacklisted: blacklisted,
      p_reason: reason
    });
    if (error) throw error;
  }

  async function handleToggle(student: Student) {
    if (isSaving) return;
    if (student.is_blacklisted) {
      const result = await Swal.fire({
        icon: "warning",
        title: "Clear this blacklist?",
        text: `Allow ${student.full_name} to check in at the gate again?`,
        showCancelButton: true,
        confirmButtonText: "Clear blacklist",
        cancelButtonText: "Keep blocked"
      });
      if (!result.isConfirmed) return;
    } else {
      const result = await Swal.fire({
        title: "Blacklist student",
        text: `${student.full_name} will be blocked at the gate.`,
        input: "textarea",
        inputLabel: "Reason",
        inputPlaceholder: "Enter the unpaid or non-compliance reason…",
        inputAttributes: { "aria-label": "Blacklist reason" },
        showCancelButton: true,
        confirmButtonText: "Block entry",
        cancelButtonText: "Cancel",
        preConfirm: (value) => {
          if (!String(value ?? "").trim()) {
            Swal.showValidationMessage("A reason is required.");
            return false;
          }
          return String(value).trim();
        }
      });
      if (!result.isConfirmed || typeof result.value !== "string") return;
      try {
        setIsSaving(true);
        await changeBlacklist(student, true, result.value);
        await loadStudents();
        await Swal.fire({ icon: "success", title: "Student blacklisted", timer: 2000, showConfirmButton: false });
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : "Could not blacklist student.");
      } finally {
        setIsSaving(false);
      }
      return;
    }

    try {
      setIsSaving(true);
      await changeBlacklist(student, false, null);
      await loadStudents();
      await Swal.fire({ icon: "success", title: "Blacklist cleared", timer: 2000, showConfirmButton: false });
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Could not clear blacklist.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !supabase) return;
    setErrorMessage("");
    setNotice("");
    setImportedCount(null);
    setRejectedRows([]);
    setIsSaving(true);
    try {
      const rows = await csvRows(file);
      if (!rows.length) throw new Error("The CSV file contains no blacklist rows.");

      const entries = new Map<string, { reason: string; rowNumber: number; row: CsvRow }>();
      const rejected: RejectedBlacklistRow[] = [];
      rows.forEach((row, index) => {
        const rowNumber = index + 2;
        const originalNumber = getStudentNumber(row);
        const number = normalizeImportedStudentNumber(originalNumber);
        const reason = csvValue(row, (header) => [
          "reason",
          "reasons",
          "blacklistreason",
          "statusreason",
          "noncompliance",
          "noncompliancereason",
          "unpaidreason",
          "remarks"
        ].includes(header));
        const reasons: string[] = [];
        if (!number) reasons.push("Invalid or missing student number; expected 0000-00000-BN-0.");
        if (!reason) reasons.push("Missing blacklist reason.");
        if (number && entries.has(number)) reasons.push("Duplicate student number in this CSV.");

        if (reasons.length) {
          rejected.push({ rowNumber, row, reason: reasons.join(" ") });
        } else if (number) {
          entries.set(number, { reason, rowNumber, row });
        }
      });

      const currentStudents = await fetchAllStudents(supabase);
      setStudents(currentStudents);
      const byNumber = new Map(currentStudents.map((student) => [student.student_number.toLocaleUpperCase(), student]));
      const importable: Array<{ student: Student; reason: string; rowNumber: number; row: CsvRow }> = [];
      for (const [number, entry] of entries) {
        const student = byNumber.get(number);
        if (student) importable.push({ student, ...entry });
        else rejected.push({
          rowNumber: entry.rowNumber,
          row: entry.row,
          reason: `Student number ${number} is not in the masterlist.`
        });
      }

      if (!importable.length) {
        setImportedCount(0);
        setRejectedRows(rejected);
        setNotice("Blacklist CSV import complete.");
        await Swal.fire({
          icon: "warning",
          title: "No blacklist rows imported",
          text: `0 imported; ${rejected.length} rejected. Download the rejected rows to review them.`,
          confirmButtonText: "Close"
        });
        return;
      }

      const confirmation = await Swal.fire({
        icon: "warning",
        title: `Blacklist ${importable.length} students?`,
        text: `${rejected.length} row(s) will be rejected for invalid numbers, missing reasons, duplicates, or students not in the masterlist.`,
        showCancelButton: true,
        confirmButtonText: "Import blacklist"
      });
      if (!confirmation.isConfirmed) return;

      let processed = 0;
      for (let start = 0; start < importable.length; start += 10) {
        const batch = importable.slice(start, start + 10);
        const results = await Promise.allSettled(batch.map(({ student, reason }) => changeBlacklist(student, true, reason)));
        results.forEach((result, index) => {
          const entry = batch[index];
          if (result.status === "fulfilled") {
            processed += 1;
          } else {
            rejected.push({
              rowNumber: entry.rowNumber,
              row: entry.row,
              reason: `Could not update blacklist: ${getErrorMessage(result.reason, "Unexpected database error.")}`
            });
          }
        });
      }

      await loadStudents();
      setImportedCount(processed);
      setRejectedRows(rejected);
      setNotice("Blacklist CSV import complete.");
      await Swal.fire({
        icon: rejected.length ? "warning" : "success",
        title: "Blacklist import complete",
        text: `${processed} imported; ${rejected.length} rejected.`,
        timer: rejected.length ? undefined : 2000,
        showConfirmButton: rejected.length > 0
      });
    } catch (error) {
      setErrorMessage(getErrorMessage(error, "Blacklist CSV import failed."));
    } finally {
      setIsSaving(false);
    }
  }

  function downloadRejectedBlacklistRows() {
    if (!rejectedRows.length) return;
    const sourceHeaders = [...new Set(rejectedRows.flatMap(({ row }) => Object.keys(row)))];
    saveCsv("paskosiyahan-rejected-blacklist-rows.csv", [
      [...sourceHeaders, "CSV Row", "Rejection Reason"],
      ...rejectedRows.map(({ row, rowNumber, reason }) => [
        ...sourceHeaders.map((header) => row[header] ?? ""),
        String(rowNumber),
        reason
      ])
    ]);
  }

  return (
    <div className="admin-content">
      <div className="admin-page-heading">
        <div><div className="eyebrow">ENTRY CLEARANCE</div><h1>Blacklist / Non-compliant</h1><p>Blocked students cannot be checked in. Every status change is audited.</p></div>
        <div className="admin-heading-actions">
          <input ref={csvInput} className="visually-hidden" type="file" accept=".csv,text/csv" onChange={handleImport} />
          <button className="btn btn-outline btn-sm" type="button" onClick={() => csvInput.current?.click()} disabled={isSaving}>
            {isSaving ? <LoadingIndicator label="Importing" compact /> : "Import blacklist CSV"}
          </button>
          <button className="btn btn-outline btn-sm" type="button" onClick={downloadBlacklistTemplate}>Download CSV template</button>
        </div>
      </div>

      {errorMessage && <div className="alert alert-error board-alert" role="alert">{errorMessage}</div>}
      {notice && (
        <div className="alert alert-success admin-notice" role="status">
          <span>{notice}{importedCount !== null ? ` Imported: ${importedCount} · Rejected: ${rejectedRows.length}.` : ""}</span>
          {rejectedRows.length > 0 && (
            <button className="btn btn-outline btn-xs" type="button" onClick={downloadRejectedBlacklistRows}>
              Download rejected rows CSV
            </button>
          )}
        </div>
      )}

      <section className="admin-card">
        <div className="list-toolbar">
          <input className="form-control admin-search" type="search" placeholder="Search student or reason…" value={search} onChange={(event) => setSearch(event.target.value)} />
          <select className="form-select status-select" value={showBlacklisted ? "blocked" : "cleared"} onChange={(event) => setShowBlacklisted(event.target.value === "blocked")}>
            <option value="blocked">Blacklisted</option><option value="cleared">Cleared students</option>
          </select>
          <span className="muted-copy">{isLoading ? <LoadingIndicator label="Loading blacklist…" compact /> : `${filtered.length} records`}</span>
        </div>
        <div className="table-responsive">
          <table className="table admin-table"><thead><tr><th>Student Number</th><th>Name</th><th>Program / Section</th><th>Reason</th><th>Action</th></tr></thead>
            <tbody>
              {isLoading && <tr><td className="table-loading" colSpan={5}><LoadingIndicator label="Loading blacklist records…" /></td></tr>}
              {filtered.map((student) => (
                <tr key={student.id}>
                  <td className="student-number-cell">{student.student_number}</td><td>{student.full_name}</td><td>{sectionName(student)}</td>
                  <td>{student.blacklist_reason || <span className="muted-copy">—</span>}</td>
                  <td>{student.is_blacklisted
                    ? <button className="btn btn-outline btn-xs" type="button" onClick={() => void handleToggle(student)} disabled={isSaving}>Clear block</button>
                    : <button className="btn btn-danger btn-xs" type="button" onClick={() => void handleToggle(student)} disabled={isSaving}>Blacklist</button>}</td>
                </tr>
              ))}
              {!isLoading && !filtered.length && <tr><td className="table-empty" colSpan={5}>No students in this list.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
      <p className="admin-help">Blacklist CSV needs <strong>Student Number</strong> and <strong>Reason</strong> columns. Students must already exist in the masterlist.</p>
    </div>
  );
}

function AttendanceManager() {
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const [students, setStudents] = useState<Student[]>([]);
  const [logs, setLogs] = useState<AttendanceLog[]>([]);
  const [search, setSearch] = useState("");
  const [selectedSection, setSelectedSection] = useState("all");
  const [selectedProgram, setSelectedProgram] = useState("all");
  const [selectedDate, setSelectedDate] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [isExporting, setIsExporting] = useState(false);

  const loadLogs = useCallback(async () => {
    if (!supabase) {
      setErrorMessage("Supabase is not configured. Check .env.local.");
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    try {
      const [studentRows, attendanceRows] = await Promise.all([
        fetchAllStudents(supabase),
        fetchAllAttendance(supabase)
      ]);
      setStudents(studentRows);
      setLogs(attendanceRows);
      setErrorMessage("");
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Could not load attendance records.");
    } finally {
      setIsLoading(false);
    }
  }, [supabase]);

  useEffect(() => { void loadLogs(); }, [loadLogs]);

  const programs = useMemo(() => [...new Set(students.map((student) => student.program))].sort(), [students]);
  const sections = useMemo(() => [...new Set(students.map(sectionName))].sort(), [students]);
  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return logs.filter((log) => selectedSection === "all" || sectionName(log) === selectedSection)
      .filter((log) => selectedProgram === "all" || log.program === selectedProgram)
      .filter((log) => !selectedDate || new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date(log.time_in)) === selectedDate)
      .filter((log) => !query || [log.student_number, log.full_name, log.program, log.year_section].some((value) => value.toLocaleLowerCase().includes(query)));
  }, [logs, search, selectedDate, selectedProgram, selectedSection]);

  const groupedForms = useMemo(() => {
    const checkedInByStudent = new Map(filtered.map((log) => [log.student_id, log]));
    const groups = new Map<string, AttendancePdfRow[]>();
    for (const student of students) {
      const section = sectionName(student);
      const query = search.trim().toLocaleLowerCase();
      if (selectedSection !== "all" && section !== selectedSection) continue;
      if (selectedProgram !== "all" && student.program !== selectedProgram) continue;
      if (query && ![student.student_number, student.full_name, student.program, student.year_section]
        .some((value) => value.toLocaleLowerCase().includes(query))) continue;

      const rows = groups.get(section) ?? [];
      const attendance = checkedInByStudent.get(student.id);
      rows.push({
        student_number: student.student_number,
        full_name: student.full_name,
        program: student.program,
        year_section: student.year_section,
        time_in: attendance?.time_in ?? null
      });
      groups.set(section, rows);
    }
    return [...groups.entries()]
      .map(([section, rows]) => [section, rows.sort((a, b) => a.full_name.localeCompare(b.full_name))] as const)
      .sort(([first], [second]) => first.localeCompare(second));
  }, [filtered, search, selectedProgram, selectedSection, students]);

  async function exportPdf(print: boolean, rows: AttendancePdfRow[] = filtered, section?: string) {
    if (!rows.length) {
      setErrorMessage("There are no attendance rows matching these filters.");
      return;
    }
    setIsExporting(true);
    setErrorMessage("");
    try {
      const { makeAttendancePdf } = await import("@/lib/attendance-pdf");
      const heading = section
        ? `Attendance — ${section}`
        : selectedSection === "all" ? "Paskosiyahan 2026 — Central Attendance" : `Attendance — ${selectedSection}`;
      await makeAttendancePdf(rows, heading, print);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Could not create attendance PDF.");
    } finally {
      setIsExporting(false);
    }
  }

  function exportCsv() {
    saveCsv("paskosiyahan-attendance.csv", [
      ["Student Number", "Name", "Program", "Year-Section", "Time In"],
      ...filtered.map((log) => [log.student_number, log.full_name, log.program, log.year_section,
        new Intl.DateTimeFormat("en-PH", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Manila" }).format(new Date(log.time_in))])
    ]);
  }

  return (
    <div className="admin-content">
      <div className="admin-page-heading">
        <div><div className="eyebrow">EVENT RECORDS</div><h1>Attendance records</h1><p>Filter attendance by block, program, date, and student. Export whole-event or per-section forms.</p></div>
        <button className="btn btn-outline btn-sm" type="button" onClick={() => void loadLogs()} disabled={isLoading}>{isLoading ? "Refreshing…" : "Refresh"}</button>
      </div>

      {errorMessage && <div className="alert alert-error board-alert" role="alert">{errorMessage}</div>}

      <section className="admin-card">
        <div className="attendance-filters">
          <label>Block / section<select className="form-select" value={selectedSection} onChange={(event) => setSelectedSection(event.target.value)}>
            <option value="all">All sections</option>{sections.map((section) => <option value={section} key={section}>{section}</option>)}
          </select></label>
          <label>Program<select className="form-select" value={selectedProgram} onChange={(event) => setSelectedProgram(event.target.value)}>
            <option value="all">All programs</option>{programs.map((program) => <option value={program} key={program}>{program}</option>)}
          </select></label>
          <label>Date<input className="form-control" type="date" value={selectedDate} onChange={(event) => setSelectedDate(event.target.value)} /></label>
          <label>Search<input className="form-control" type="search" placeholder="Name or student number" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        </div>
        <div className="export-toolbar">
          <span className="muted-copy">{isLoading ? <LoadingIndicator label="Loading attendance…" compact /> : `${filtered.length} attendance record(s)`}</span>
          <div className="admin-heading-actions">
            <button className="btn btn-outline btn-sm" type="button" onClick={exportCsv} disabled={!filtered.length}>Export CSV</button>
            <button className="btn btn-outline btn-sm" type="button" onClick={() => void exportPdf(false)} disabled={isExporting || !filtered.length}>
              {isExporting ? <LoadingIndicator label="Preparing" compact /> : "Download PDF"}
            </button>
            <button className="btn btn-primary btn-sm" type="button" onClick={() => void exportPdf(true)} disabled={isExporting || !filtered.length}>
              {isExporting ? <LoadingIndicator label="Preparing" compact /> : "Print form"}
            </button>
          </div>
        </div>
      </section>
      <div className="section-results-heading">
        <div><div className="eyebrow">SECTIONED ATTENDANCE FORMS</div><h2>Attendance by block / section</h2></div>
        <span className="muted-copy">{groupedForms.length} block(s)</span>
      </div>
      {isLoading ? (
        <section className="admin-card"><LoadingIndicator label="Loading block rosters…" /></section>
      ) : !groupedForms.length ? (
        <section className="admin-card admin-empty">No student blocks match the selected filters.</section>
      ) : (
        <div className="attendance-section-list">
          {groupedForms.map(([section, rows]) => (
            <section className="admin-card attendance-section-card" key={section}>
              <div className="attendance-section-heading">
                <div>
                  <div className="eyebrow">BLOCK / SECTION</div>
                  <h3>{section}</h3>
                  <span className="muted-copy">{rows.filter((row) => row.time_in).length} of {rows.length} students checked in</span>
                </div>
                <div className="admin-heading-actions">
                  <button className="btn btn-outline btn-sm" type="button" onClick={() => void exportPdf(false, rows, section)} disabled={isExporting}>
                    {isExporting ? <LoadingIndicator label="Preparing" compact /> : "Download form"}
                  </button>
                  <button className="btn btn-primary btn-sm" type="button" onClick={() => void exportPdf(true, rows, section)} disabled={isExporting}>
                    {isExporting ? <LoadingIndicator label="Preparing" compact /> : "Print section"}
                  </button>
                </div>
              </div>
              <div className="table-responsive">
                <table className="table admin-table attendance-section-table">
                  <thead><tr><th>No.</th><th>Student Number</th><th>Name</th><th>Time In</th></tr></thead>
                  <tbody>
                    {rows.map((log, index) => (
                      <tr key={log.student_number}>
                        <td>{index + 1}</td>
                        <td className="student-number-cell">{log.student_number}</td>
                        <td>{log.full_name}</td>
                        <td className="time-cell">{log.time_in ? new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", dateStyle: "short", timeStyle: "short" }).format(new Date(log.time_in)) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      )}
      <p className="admin-help">Each form uses the official CSC header/footer artwork and lists student attendance details.</p>
    </div>
  );
}
