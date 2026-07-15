import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AppWorkspace } from "@/components/app-workspace";
import { effectivePerspective, getSession } from "@/lib/auth/session";
import { readState } from "@/lib/server/state-store";

export const metadata: Metadata = { title: "სამუშაოები" };
export const dynamic = "force-dynamic";

export default async function WorkspacePage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const params = await searchParams;
  const perspective = effectivePerspective(session, params.view);
  const state = await readState();
  return <AppWorkspace user={session} perspective={perspective} initialState={state} />;
}
