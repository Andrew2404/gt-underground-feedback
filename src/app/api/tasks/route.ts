import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { createInspectionTask } from "@/lib/server/state-store";

const createSchema = z.object({ locationId: z.string().min(1).max(500) });

export async function POST(request: Request) {
  const user = await getSession();
  if (!user) return NextResponse.json({ error: "სესია დასრულდა" }, { status: 401 });
  const input = createSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "აირჩიეთ ლოკაცია" }, { status: 400 });
  try {
    return NextResponse.json({ task: await createInspectionTask(input.data.locationId, user) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "შემოწმება ვერ შეიქმნა" }, { status: 400 });
  }
}

