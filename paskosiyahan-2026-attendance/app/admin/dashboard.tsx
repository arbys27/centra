"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { fetchAllAttendance, fetchAllStudents, sectionName, type AttendanceLog, type Student } from "@/lib/admin-data";
import LoadingIndicator from "@/components/loading-indicator";

type SummaryState = {
  students: Student[];
  attendance: AttendanceLog[];
};

export default function AdminDashboard() {
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const [summary, setSummary] = useState<SummaryState>({ students: [], attendance: [] });
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");

  const loadSummary = useCallback(async () => {
    if (!supabase) {
      setErrorMessage("Supabase is not configured. Check .env.local.");
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setErrorMessage("");
    try {
      const [students, attendance] = await Promise.all([
        fetchAllStudents(supabase),
        fetchAllAttendance(supabase)
      ]);
      setSummary({ students, attendance });
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Could not load admin dashboard.");
    } finally {
      setIsLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const sectionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const log of summary.attendance) {
      const section = sectionName(log);
      counts.set(section, (counts.get(section) ?? 0) + 1);
    }
    return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [summary.attendance]);

  const programCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const log of summary.attendance) counts.set(log.program, (counts.get(log.program) ?? 0) + 1);
    return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [summary.attendance]);

  return (
    <div className="admin-content">
      <div className="admin-page-heading">
        <div><div className="eyebrow">EVENT OPERATIONS</div><h1>Admin dashboard</h1><p>Attendance overview and event data management.</p></div>
        <button className="btn btn-outline btn-sm" type="button" onClick={() => void loadSummary()} disabled={isLoading}>
          {isLoading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {errorMessage && <div className="alert alert-error board-alert" role="alert">{errorMessage}</div>}

      <div className="admin-stat-grid">
        <StatCard label="Total logged in" value={summary.attendance.length} loading={isLoading} />
        <StatCard label="Registered students" value={summary.students.length} loading={isLoading} />
        <StatCard label="Blacklisted" value={summary.students.filter((student) => student.is_blacklisted).length} loading={isLoading} />
        <StatCard label="Blocks with attendance" value={sectionCounts.length} loading={isLoading} />
      </div>

      <div className="admin-dashboard-grid">
        <section className="admin-card">
          <div className="admin-card-heading"><div><div className="eyebrow">BY BLOCK / SECTION</div><h2>Attendance summary</h2></div><Link href="/admin/attendance">View all</Link></div>
          {sectionCounts.length ? (
            <div className="table-responsive">
              <table className="table admin-table"><thead><tr><th>Block / Section</th><th className="number-cell">Logged</th></tr></thead>
                <tbody>{sectionCounts.map(([name, count]) => <tr key={name}><td>{name}</td><td className="number-cell">{count}</td></tr>)}</tbody>
              </table>
            </div>
          ) : isLoading ? <LoadingIndicator label="Loading attendance summary…" /> : <p className="admin-empty">No attendance records yet.</p>}
        </section>
        <section className="admin-card">
          <div className="admin-card-heading"><div><div className="eyebrow">BY PROGRAM</div><h2>Program totals</h2></div></div>
          {programCounts.length ? (
            <div className="summary-list">
              {programCounts.map(([program, count]) => <div className="summary-list-row" key={program}><span>{program}</span><strong>{count}</strong></div>)}
            </div>
          ) : isLoading ? <LoadingIndicator label="Loading program totals…" /> : <p className="admin-empty">Program totals will appear after students check in.</p>}
        </section>
      </div>

      <section className="admin-card quick-actions">
        <div><div className="eyebrow">QUICK ACTIONS</div><h2>Manage event data</h2></div>
        <div className="quick-action-links">
          <Link className="btn btn-primary" href="/admin/students">Manage students / import CSV</Link>
          <Link className="btn btn-outline" href="/admin/blacklist">Manage blacklist</Link>
          <Link className="btn btn-outline" href="/admin/attendance">Download attendance forms</Link>
        </div>
      </section>
    </div>
  );
}

function StatCard({ label, value, loading }: { label: string; value: number; loading: boolean }) {
  return <div className="admin-stat-card"><span>{label}</span><strong>{loading ? <LoadingIndicator label="Loading" compact /> : value.toLocaleString("en-PH")}</strong></div>;
}
