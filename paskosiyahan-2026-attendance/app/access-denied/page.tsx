import Link from "next/link";
import CouncilLogo from "@/components/council-logo";

export default function AccessDeniedPage() {
  return (
    <main className="login-page">
      <header className="login-brand">
        <CouncilLogo className="council-logo" />
        <div>
          <div className="eyebrow">14th Central Student Council · PUP Biñan Campus</div>
          <h1>Paskosiyahan <span>2026</span></h1>
        </div>
      </header>
      <section className="login-card">
        <div className="scanner-kicker">ACCESS NOT AVAILABLE</div>
        <h2>Account access required</h2>
        <p>Your account is not authorized to open this page. Admin modules require an active admin profile; gate access requires an active staff or admin profile.</p>
        <p>Ask the event administrator to review your account in <code>public.profiles</code>.</p>
        <Link className="btn btn-primary login-button" href="/login">Return to sign in</Link>
      </section>
      <footer className="gate-footer">Authorized staff only · PUP Biñan Campus</footer>
    </main>
  );
}
