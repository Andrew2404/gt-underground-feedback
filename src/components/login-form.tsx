"use client";

import { useState } from "react";
import { Eye, EyeOff, LockKeyhole, LogIn, UserRound } from "lucide-react";

export function LoginForm() {
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setPending(true);
    const data = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: data.get("username"), password: data.get("password") }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "შესვლა ვერ მოხერხდა");
      window.location.assign("/app");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "შესვლა ვერ მოხერხდა");
      setPending(false);
    }
  }

  return (
    <form className="login-form" onSubmit={submit}>
      <label className="field-label" htmlFor="username">მომხმარებელი</label>
      <div className="input-shell">
        <UserRound size={19} aria-hidden="true" />
        <input id="username" name="username" autoComplete="username" placeholder="მაგ. gt-service" required autoFocus />
      </div>
      <label className="field-label" htmlFor="password">პაროლი</label>
      <div className="input-shell">
        <LockKeyhole size={19} aria-hidden="true" />
        <input id="password" name="password" type={showPassword ? "text" : "password"} autoComplete="current-password" placeholder="••••••••••••" required />
        <button className="icon-button icon-button--inside" type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? "პაროლის დამალვა" : "პაროლის ჩვენება"}>
          {showPassword ? <EyeOff size={19} /> : <Eye size={19} />}
        </button>
      </div>
      {error ? <div className="form-error" role="alert">{error}</div> : null}
      <button className="button button--primary button--large button--full" disabled={pending}>
        {pending ? <span className="spinner" /> : <LogIn size={20} />}
        {pending ? "მოწმდება…" : "შესვლა"}
      </button>
      {process.env.NODE_ENV !== "production" ? (
        <details className="demo-access">
          <summary>ლოკალური დემო ანგარიშები</summary>
          <p><code>gio</code>, <code>gt-service</code>, <code>tbilservice-office</code>, <code>tbilservice-inspection</code></p>
          <p>პაროლი: <code>gt-demo-2026</code></p>
        </details>
      ) : null}
    </form>
  );
}

