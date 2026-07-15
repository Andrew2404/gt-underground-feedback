import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { NewInspection } from "@/components/new-inspection";
import { getSession } from "@/lib/auth/session";
import { listLocations } from "@/lib/server/state-store";

export const metadata: Metadata = { title: "ახალი შემოწმება" };
export const dynamic = "force-dynamic";

export default async function NewInspectionPage() {
  const user = await getSession();
  if (!user) redirect("/login");
  if (user.perspective !== "service") redirect("/app");
  return <NewInspection locations={await listLocations()} />;
}
