"use client";

import { FormEvent, useState } from "react";
import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import LoadingIndicator from "@/components/loading-indicator";

export default function LoginForm({ nextPath }: { nextPath?: string }) {
  const router = useRouter();
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || isSubmitting) return;

    setErrorMessage("");
    setIsSubmitting(true);
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) {
        const detail = error.message.toLowerCase();
        if (detail.includes("invalid login credentials")) {
          throw new Error(
            "Supabase rejected this email/password. Confirm the account exists in the configured Supabase project and that its password was saved."
          );
        }
        if (detail.includes("email not confirmed")) {
          throw new Error("Confirm this email address using the verification email, then sign in again.");
        }
        throw new Error(`Supabase sign-in failed: ${error.message}`);
      }
      if (!data.user) throw new Error("Supabase did not return a signed-in user.");

      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("role, is_active")
        .eq("id", data.user.id)
        .maybeSingle();

      if (profileError) throw new Error(`Could not verify your staff profile: ${profileError.message}`);
      if (!profile || !profile.is_active || !["admin", "staff"].includes(profile.role)) {
        await supabase.auth.signOut();
        throw new Error("This account has no active staff profile. Ask an administrator to enable access.");
      }

      const destination = nextPath?.startsWith("/") && !nextPath.startsWith("//")
        ? nextPath
        : profile.role === "admin" ? "/admin" : "/";
      router.replace(destination);
      router.refresh();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Unable to sign in. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form className="login-form" onSubmit={handleSubmit}>
      <label htmlFor="login-email">Email</label>
      <input
        id="login-email"
        className="form-control"
        type="email"
        autoComplete="username"
        required
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        disabled={isSubmitting || !supabase}
      />
      <label htmlFor="login-password">Password</label>
      <input
        id="login-password"
        className="form-control"
        type="password"
        autoComplete="current-password"
        required
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        disabled={isSubmitting || !supabase}
      />
      {errorMessage && <div className="login-error" role="alert">{errorMessage}</div>}
      <button className="btn btn-primary login-button" type="submit" disabled={isSubmitting || !supabase}>
        {isSubmitting ? <LoadingIndicator label="Signing in" compact /> : "Sign in"}
      </button>
    </form>
  );
}
