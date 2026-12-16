import LoginForm from "./login-form";
import CouncilLogo from "@/components/council-logo";

export default function LoginPage({
  searchParams
}: {
  searchParams: { setup?: string; next?: string };
}) {
  return (
    <main className="login-page">
      <header className="login-brand">
        <CouncilLogo className="council-logo" />
        <div>
          <div className="eyebrow">14th Central Student Council · PUP Biñan Campus</div>
          <h1>Paskosiyahan <span>2026</span></h1>
          <p>Gate attendance management</p>
        </div>
      </header>

      <section className="login-card">
        <div className="scanner-kicker">REGISTRATION DESK</div>
        <h2>Sign in</h2>
        <p>Use your authorized admin or registration staff account.</p>
        {searchParams.setup === "missing" && (
          <div className="login-error" role="alert">
            Supabase is not configured. Add the project URL and public anon key to <code>.env.local</code>, then restart the app.
          </div>
        )}
        <LoginForm nextPath={searchParams.next} />
      </section>
      <footer className="gate-footer">Authorized staff only · PUP Biñan Campus</footer>
    </main>
  );
}
