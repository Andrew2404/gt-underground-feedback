import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { TaskWorkspace } from "@/components/task-workspace";
import { effectivePerspective, getSession } from "@/lib/auth/session";
import { readState } from "@/lib/server/state-store";

export const metadata: Metadata = { title: "სამუშაო" };
export const dynamic = "force-dynamic";

export default async function TaskPage({
  params,
  searchParams,
}: {
  params: Promise<{ taskId: string }>;
  searchParams: Promise<{ view?: string }>;
}) {
  const user = await getSession();
  if (!user) redirect("/login");
  const [{ taskId }, query, state] = await Promise.all([params, searchParams, readState()]);
  const task = state.tasks.find((candidate) => candidate.id === taskId);
  if (!task) notFound();
  return <TaskWorkspace user={user} perspective={effectivePerspective(user, query.view)} initialTask={task} catalog={state.catalog} />;
}
