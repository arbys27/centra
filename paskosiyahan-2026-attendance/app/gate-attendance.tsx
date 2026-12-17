"use client";

import { ChangeEvent, FormEvent, KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Swal from "sweetalert2";
import {
  canonicalProgram,
  canonicalYearSection,
  isValidProgramSection,
  PROGRAM_OPTIONS,
  YEAR_SECTIONS_BY_PROGRAM,
  yearSectionLabel
} from "@/lib/academic-sections";
import CouncilLogo from "@/components/council-logo";
import LoadingIndicator from "@/components/loading-indicator";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

type AttendanceLog = {
  id: string;
  student_number: string;
  full_name: string;
  program: string;
  year_section: string;
  time_in: string;
};

type GateResult = {
  status: "success" | "not_found" | "blocked" | "duplicate";
  student_number: string | null;
  full_name: string | null;
  program: string | null;
  year_section: string | null;
  time_in: string | null;
  reason: string | null;
};

type ManualRegistrationResult = {
  status: "success" | "already_exists";
  student_number: string;
  full_name: string;
  program: string;
  year_section: string;
  time_in: string | null;
};

function isManualRegistrationResult(value: unknown): value is ManualRegistrationResult {
  if (typeof value !== "object" || value === null) return false;
  const result = value as Record<string, unknown>;
  return ["success", "already_exists"].includes(String(result.status))
    && ["student_number", "full_name", "program", "year_section"]
      .every((field) => typeof result[field] === "string")
    && (result.time_in === null || typeof result.time_in === "string");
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

function isAttendanceLog(value: unknown): value is AttendanceLog {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return ["id", "student_number", "full_name", "program", "year_section", "time_in"]
    .every((field) => typeof row[field] === "string");
}

function isGateResult(value: unknown): value is GateResult {
  if (typeof value !== "object" || value === null) return false;
  const result = value as Record<string, unknown>;
  return ["success", "not_found", "blocked", "duplicate"].includes(String(result.status))
    && ["student_number", "full_name", "program", "year_section", "time_in", "reason"]
      .every((field) => result[field] === null || typeof result[field] === "string");
}

function formatTime(value: string) {
  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true
  }).format(new Date(value));
}

function formatStudentNumber(value: string) {
  const compact = value.replace(/-/g, "");
  const match = compact.match(/^(\d{0,9})(B(?:N\d?)?)?$/i);
  if (!match) return value;

  const digits = match[1];
  const suffix = (match[2] ?? "").toUpperCase();
  const formattedDigits = digits.length > 4
    ? `${digits.slice(0, 4)}-${digits.slice(4)}`
    : digits;

  if (suffix) {
    if (suffix === "B") return `${formattedDigits}-B`;
    if (suffix === "BN") return `${formattedDigits}-BN-`;
    return `${formattedDigits}-BN-${suffix.slice(2)}`;
  }
  return digits.length === 4 || digits.length === 9
    ? `${formattedDigits}-`
    : formattedDigits;
}

function getSectionLabel(log: Pick<AttendanceLog, "program" | "year_section">) {
  const program = canonicalProgram(log.program) ?? log.program.trim();
  const section = canonicalYearSection(log.year_section) ?? log.year_section.trim();
  if (!section) return program || "Unassigned section";
  const label = yearSectionLabel(section);
  return label.toLocaleUpperCase().startsWith(program.toLocaleUpperCase())
    ? label
    : `${program} ${label}`;
}

export default function GateAttendance() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const [studentNumber, setStudentNumber] = useState("");
  const [logs, setLogs] = useState<AttendanceLog[]>([]);
  const [isLoadingLogs, setIsLoadingLogs] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isManualSubmitting, setIsManualSubmitting] = useState(false);
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualStudentNumber, setManualStudentNumber] = useState("");
  const [manualFullName, setManualFullName] = useState("");
  const [manualProgram, setManualProgram] = useState("");
  const [manualYearSection, setManualYearSection] = useState("");
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [boardError, setBoardError] = useState("");
  const manualCanonicalProgram = canonicalProgram(manualProgram);

  function handleStudentNumberChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const caretPosition = input.selectionStart ?? input.value.length;
    const formatted = formatStudentNumber(input.value);
    setStudentNumber(formatted);

    const formattedCaret = formatStudentNumber(input.value.slice(0, caretPosition)).length;
    requestAnimationFrame(() => input.setSelectionRange(formattedCaret, formattedCaret));
  }

  function handleStudentNumberKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const caretPosition = input.selectionStart;
    if (caretPosition === null || caretPosition !== input.selectionEnd) return;

    let deletePosition = -1;
    if (event.key === "Backspace" && input.value[caretPosition - 1] === "-") {
      deletePosition = caretPosition - 2;
    } else if (event.key === "Delete" && input.value[caretPosition] === "-") {
      deletePosition = caretPosition + 1;
    }

    if (deletePosition < 0 || deletePosition >= input.value.length) return;
    event.preventDefault();
    const nextValue = input.value.slice(0, deletePosition) + input.value.slice(deletePosition + 1);
    const formatted = formatStudentNumber(nextValue);
    const formattedCaret = formatStudentNumber(nextValue.slice(0, deletePosition)).length;
    setStudentNumber(formatted);
    requestAnimationFrame(() => input.setSelectionRange(formattedCaret, formattedCaret));
  }

  const refreshLogs = useCallback(async () => {
    if (!supabase) return;

    setIsLoadingLogs(true);
    const { data, error } = await supabase
      .from("attendance_logs")
      .select("id, student_number, full_name, program, year_section, time_in")
      .order("time_in", { ascending: false })
      .limit(500);

    if (error) {
      setBoardError(`Could not load live attendance: ${error.message}`);
      setIsLoadingLogs(false);
      return;
    }

    setBoardError("");
    setLogs(data ?? []);
    setIsLoadingLogs(false);
  }, [supabase]);

  useEffect(() => {
    inputRef.current?.focus();
    if (!supabase) {
      setIsLoadingLogs(false);
      return;
    }

    void refreshLogs();
    void supabase.auth.getUser().then(async ({ data, error }) => {
      if (error || !data.user) return;
      const { data: profile } = await supabase
        .from("profiles")
        .select("role, is_active")
        .eq("id", data.user.id)
        .maybeSingle();
      setIsAdmin(profile?.is_active === true && profile.role === "admin");
    });

    const channel: RealtimeChannel = supabase
      .channel("gate-attendance-board")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "attendance_logs" }, (payload) => {
        if (!isAttendanceLog(payload.new)) {
          setBoardError("Received an invalid live attendance update.");
          return;
        }

        const newLog = payload.new;
        setLogs((current) => [
          newLog,
          ...current.filter((log) => log.id !== newLog.id)
        ].sort((first, second) => Date.parse(second.time_in) - Date.parse(first.time_in)).slice(0, 500));
      })
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setBoardError("Live updates are unavailable. Reload the page to refresh attendance.");
        }
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [refreshLogs, supabase]);

  const sections = useMemo(() => {
    const grouped = new Map<string, AttendanceLog[]>();
    for (const log of logs) {
      const label = getSectionLabel(log);
      const sectionLogs = grouped.get(label) ?? [];
      sectionLogs.push(log);
      grouped.set(label, sectionLogs);
    }

    return [...grouped.entries()].sort(([first], [second]) => first.localeCompare(second));
  }, [logs]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const number = studentNumber.trim();
    if (!number || isSubmitting) return;

    if (!supabase) {
      setBoardError("Supabase is not configured. Add the public Supabase URL and anon key to .env.local.");
      return;
    }

    setIsSubmitting(true);
    try {
      const { data, error } = await supabase.rpc("log_gate_attendance", {
        p_student_number: number
      });
      if (error) throw error;

      const result: unknown = Array.isArray(data) ? data[0] : data;
      if (!isGateResult(result)) throw new Error("The attendance service returned an invalid result.");

      if (result.status === "success") {
        await refreshLogs();
        await Swal.fire({
          icon: "success",
          title: "Entry recorded",
          text: `${result.full_name} · ${result.program} ${result.year_section}`,
          timer: 2000,
          timerProgressBar: true,
          showConfirmButton: false
        });
      } else if (result.status === "blocked") {
        await Swal.fire({
          icon: "error",
          title: "Entry blocked",
          text: result.reason || "This student is not cleared for entry.",
          confirmButtonText: "Close"
        });
      } else if (result.status === "duplicate") {
        await Swal.fire({
          icon: "warning",
          title: "Already checked in",
          text: `${result.full_name} has already been logged for this event.`,
          confirmButtonText: "Close"
        });
      } else {
        const choice = await Swal.fire({
          icon: "error",
          title: "Student not found",
          text: "No student matches this number. You can add their details here and record their attendance.",
          showCancelButton: true,
          confirmButtonText: "Add student & check in",
          cancelButtonText: "Close"
        });
        if (choice.isConfirmed) {
          setManualStudentNumber(number);
          setManualFullName("");
          setManualProgram("");
          setManualYearSection("");
          setShowManualForm(true);
        }
      }
    } catch (error) {
      const message = getErrorMessage(error, "Unexpected attendance error.");
      setBoardError(message);
      await Swal.fire({ icon: "error", title: "Could not record entry", text: message });
    } finally {
      setStudentNumber("");
      setIsSubmitting(false);
      inputRef.current?.focus();
    }
  }

  async function handleManualRegistration(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const number = manualStudentNumber.trim();
    const fullName = manualFullName.trim();
    if (!number || !fullName || !isValidProgramSection(manualProgram, manualYearSection) || isManualSubmitting) return;

    if (!supabase) {
      setBoardError("Supabase is not configured. Add the public Supabase URL and anon key to .env.local.");
      return;
    }

    setIsManualSubmitting(true);
    try {
      const { data, error } = await supabase.rpc("register_and_log_gate_attendance", {
        p_student_number: number,
        p_full_name: fullName,
        p_program: manualProgram,
        p_year_section: manualYearSection
      });
      if (error) throw error;

      const result: unknown = Array.isArray(data) ? data[0] : data;
      if (!isManualRegistrationResult(result)) {
        throw new Error("The manual attendance service returned an invalid result.");
      }

      if (result.status === "already_exists") {
        setShowManualForm(false);
        setStudentNumber(number);
        await Swal.fire({
          icon: "warning",
          title: "Student number already exists",
          text: "This student was added by another desk or already exists. Scan/check in the number again to verify eligibility.",
          confirmButtonText: "Continue"
        });
        return;
      }

      setShowManualForm(false);
      setManualFullName("");
      setManualProgram("");
      setManualYearSection("");
      await refreshLogs();
      await Swal.fire({
        icon: "success",
        title: "Student added and checked in",
        text: `${result.full_name} · ${result.program} ${result.year_section}`,
        timer: 2000,
        timerProgressBar: true,
        showConfirmButton: false
      });
    } catch (error) {
      const message = getErrorMessage(error, "Unexpected manual registration error.");
      setBoardError(message);
      await Swal.fire({ icon: "error", title: "Could not add student", text: message });
    } finally {
      setIsManualSubmitting(false);
      inputRef.current?.focus();
    }
  }

  async function handleSignOut() {
    if (!supabase || isSigningOut) return;

    setIsSigningOut(true);
    const { error } = await supabase.auth.signOut();
    if (error) {
      setIsSigningOut(false);
      await Swal.fire({ icon: "error", title: "Could not sign out", text: error.message });
      return;
    }

    router.replace("/login");
    router.refresh();
  }

  return (
    <main className="gate-page">
      <header className="gate-header">
        <CouncilLogo className="council-logo" />
        <div>
          <div className="eyebrow">14th Central Student Council · PUP Biñan Campus</div>
          <h1>Paskosiyahan <span>2026</span></h1>
          <p>Gate attendance management</p>
        </div>
        <div className="header-actions">
          <div className="event-status"><span className="status-dot" /> Registration desk</div>
          {isAdmin && <Link className="btn btn-outline btn-signout" href="/admin">Admin</Link>}
          <button className="btn btn-outline btn-signout" type="button" onClick={handleSignOut} disabled={isSigningOut}>
            {isSigningOut ? "Signing out…" : "Sign out"}
          </button>
        </div>
      </header>

      <section className="scanner-panel card" aria-labelledby="scan-heading">
        <div className="scanner-kicker">GATE CHECK-IN</div>
        <h2 id="scan-heading">Scan student ID</h2>
        <p className="scanner-hint">Scan the barcode or type the student number. Hyphens and “BN” capitalization are added automatically.</p>
        <form className="scanner-form" onSubmit={handleSubmit}>
          <label className="visually-hidden" htmlFor="student-number">Student number</label>
          <input
            ref={inputRef}
            id="student-number"
            className="form-control scan-input"
            type="text"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="2000-00000-BN-0"
            value={studentNumber}
            onChange={handleStudentNumberChange}
            onKeyDown={handleStudentNumberKeyDown}
            disabled={isSubmitting}
          />
          <button className="btn btn-primary scan-button" type="submit" disabled={isSubmitting || !studentNumber.trim()}>
            {isSubmitting ? <LoadingIndicator label="Checking" compact /> : "Check in"}
          </button>
        </form>
        {!supabase && <div className="setup-notice">Add Supabase credentials to <code>.env.local</code> to enable check-in.</div>}
        {showManualForm && (
          <div className="manual-registration">
            <div className="manual-registration-heading">
              <div>
                <div className="eyebrow">QUICK REGISTRATION</div>
                <h3>Add student and record attendance</h3>
              </div>
              <button
                className="text-button"
                type="button"
                onClick={() => setShowManualForm(false)}
                disabled={isManualSubmitting}
              >
                Cancel
              </button>
            </div>
            <p className="manual-registration-hint">The student record and time-in will be saved together.</p>
            <form className="manual-registration-form" onSubmit={handleManualRegistration}>
              <label className="form-field">Student number
                <input
                  className="form-control"
                  type="text"
                  autoComplete="off"
                  value={manualStudentNumber}
                  onChange={(event) => setManualStudentNumber(event.target.value)}
                  required
                  disabled={isManualSubmitting}
                />
              </label>
              <label className="form-field">Full name
                <input
                  className="form-control"
                  type="text"
                  autoComplete="name"
                  value={manualFullName}
                  onChange={(event) => setManualFullName(event.target.value)}
                  required
                  disabled={isManualSubmitting}
                />
              </label>
              <label className="form-field">Program
                <select
                  className="form-select"
                  value={manualProgram}
                  onChange={(event) => {
                    setManualProgram(event.target.value);
                    setManualYearSection("");
                  }}
                  required
                  disabled={isManualSubmitting}
                >
                  <option value="" disabled>Select program</option>
                  {PROGRAM_OPTIONS.map((program) => <option value={program} key={program}>{program}</option>)}
                </select>
              </label>
              <label className="form-field">Year-section
                <select
                  className="form-select"
                  value={manualYearSection}
                  onChange={(event) => setManualYearSection(event.target.value)}
                  required
                  disabled={isManualSubmitting || !manualProgram}
                >
                  <option value="" disabled>Select block</option>
                  {(manualCanonicalProgram ? YEAR_SECTIONS_BY_PROGRAM[manualCanonicalProgram] : [])
                    .map((section) => (
                      <option value={section} key={section}>{yearSectionLabel(section)}</option>
                    ))}
                </select>
              </label>
              <div className="manual-registration-actions">
                <button className="btn btn-primary scan-button" type="submit" disabled={isManualSubmitting}>
                  {isManualSubmitting ? <LoadingIndicator label="Saving" compact /> : "Add & check in"}
                </button>
              </div>
            </form>
          </div>
        )}
      </section>

      <section className="board-heading" aria-live="polite">
        <div>
          <div className="eyebrow">LIVE ATTENDANCE BOARD</div>
          <h2>Checked-in students</h2>
        </div>
        <div className="logged-total"><strong>{logs.length}</strong><span>logged in</span></div>
      </section>

      {boardError && <div className="alert alert-error board-alert" role="alert">{boardError}</div>}

      {isLoadingLogs ? (
        <div className="card empty-board"><LoadingIndicator label="Loading attendance records…" /></div>
      ) : !sections.length ? (
        <div className="card empty-board">
          <strong>No attendance recorded yet</strong>
          <span>New check-ins will appear here, grouped by program and section.</span>
        </div>
      ) : (
        <div className="section-grid">
          {sections.map(([section, sectionLogs]) => (
            <section className="card section-card" key={section}>
              <div className="section-card-heading">
                <h3>{section}</h3>
                <span className="badge badge-gray">{sectionLogs.length}</span>
              </div>
              <div className="table-responsive">
                <table className="table attendance-table">
                  <thead>
                    <tr><th>Student</th><th>Student No.</th><th>Time In</th></tr>
                  </thead>
                  <tbody>
                    {sectionLogs.map((log) => (
                      <tr key={log.id}>
                        <td>{log.full_name}</td>
                        <td className="student-number-cell">{log.student_number}</td>
                        <td className="time-cell">{formatTime(log.time_in)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      )}
      <footer className="gate-footer">14th Central Student Council · PUP Biñan Campus</footer>
    </main>
  );
}
