import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/login-form";
import { getSession } from "@/lib/auth/session";

export const metadata: Metadata = { title: "შესვლა" };
export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await getSession()) redirect("/app");
  return (
    <main className="login-page">
      <section className="login-brand" aria-label="GT Underground">
        <div className="brand-lockup brand-lockup--light">
          <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
          <span><strong>GT</strong><small>UNDERGROUND</small></span>
        </div>
        <div className="login-brand-copy">
          <span className="eyebrow eyebrow--light">ერთი სივრცე · ოთხი გუნდი</span>
          <h1>სამუშაო ადგილზე იწყება. ინფორმაცია იქვე რჩება.</h1>
          <p>შემოწმება, მტკიცებულება, შეთანხმება და მიღება — ერთი გამჭვირვალე პროცესით.</p>
        </div>
        <div className="login-orbit" aria-hidden="true">
          <span className="orbit-core" />
          <span className="orbit-ring orbit-ring--one" />
          <span className="orbit-ring orbit-ring--two" />
          <span className="orbit-dot orbit-dot--one" />
          <span className="orbit-dot orbit-dot--two" />
          <span className="orbit-dot orbit-dot--three" />
        </div>
      </section>
      <section className="login-panel">
        <div className="login-card">
          <div className="mobile-brand">
            <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
            <span><strong>GT</strong><small>UNDERGROUND</small></span>
          </div>
          <div>
            <span className="eyebrow">დაცული სამუშაო სივრცე</span>
            <h2>კეთილი იყოს თქვენი დაბრუნება</h2>
            <p className="muted">შედით თქვენი დეპარტამენტის ანგარიშით.</p>
          </div>
          <LoginForm />
          <div className="login-note">
            <span className="status-orb status-orb--ok" />
            <span><strong>როლი ავტომატურად განისაზღვრება.</strong><br />სხვა დეპარტამენტის არჩევა საჭირო აღარ არის.</span>
          </div>
        </div>
        <p className="login-footer">GT Group · ოპერაციული სისტემა · v0.1</p>
      </section>
    </main>
  );
}
