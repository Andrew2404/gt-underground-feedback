import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { taskActionSchema } from "@/lib/server/action-schema";
import { mutateTask } from "@/lib/server/state-store";

export async function POST(request: Request, context: { params: Promise<{ taskId: string }> }) {
  const user = await getSession();
  if (!user) return NextResponse.json({ error: "სესია დასრულდა" }, { status: 401 });
  const parsed = taskActionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "მონაცემები არასრულადაა შევსებული" }, { status: 400 });
  try {
    const { taskId } = await context.params;
    const task = await mutateTask(taskId, parsed.data, user);
    return NextResponse.json({ task });
  } catch (error) {
    const message = error instanceof Error ? error.message : "ცვლილება ვერ შეინახა";
    const conflict = message.includes("სხვა მოწყობილობაზე");
    return NextResponse.json({ error: message }, { status: conflict ? 409 : 400 });
  }
}

