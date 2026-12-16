"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ReactNode, useMemo, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import CouncilLogo from "@/components/council-logo";
import LoadingIndicator from "@/components/loading-indicator";

const links = [
  { href: "/admin", label: "Dashboard" },
  { href: "/admin/students", label: "Students" },
  { href: "/admin/blacklist", label: "Blacklist" },
  { href: "/admin/attendance", label: "Attendance records" }
];

export default function AdminFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const [isSigningOut, setIsSigningOut] = useState(false);

  async function handleSignOut() {
    if (!supabase || isSigningOut) return;
    setIsSigningOut(true);
    const { error } = await supabase.auth.signOut();
    if (error) {
      setIsSigningOut(false);
      window.alert(`Could not sign out: ${error.message}`);
      return;
    }
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className="admin-layout">
      <aside className="admin-sidebar">
        <Link className="admin-brand" href="/admin">
          <CouncilLogo className="admin-brand-logo" />
          <span><strong>Paskosiyahan 2026</strong><small>14th Central Student Council</small></span>
        </Link>
        <div className="admin-nav-label">ADMINISTRATION</div>
        <nav className="admin-nav" aria-label="Admin navigation">
          {links.map((link) => (
            <Link
              className={`admin-nav-link${pathname === link.href ? " is-active" : ""}`}
              href={link.href}
              key={link.href}
            >
              {link.label}
            </Link>
          ))}
        </nav>
        <div className="admin-sidebar-bottom">
          <Link className="admin-nav-link" href="/">Open gate screen</Link>
          <button className="admin-nav-link admin-signout" type="button" onClick={handleSignOut} disabled={isSigningOut}>
            {isSigningOut ? <LoadingIndicator label="Signing out" compact /> : "Sign out"}
          </button>
        </div>
      </aside>
      <main className="admin-main">
        <header className="admin-topbar">
          <div>
            <div className="eyebrow">14TH CENTRAL STUDENT COUNCIL · PUP BIÑAN CAMPUS</div>
            <div className="admin-topbar-title">Paskosiyahan 2026 <span>/ Administration</span></div>
          </div>
          <Link href="/" className="btn btn-outline btn-sm admin-gate-link">Gate screen</Link>
        </header>
        {children}
      </main>
    </div>
  );
}
