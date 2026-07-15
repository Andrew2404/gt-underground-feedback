import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticate, createSession } from "@/lib/auth/session";

const inputSchema = z.object({
  username: z.string().trim().min(1).max(100),
  password: z.string().min(1).max(200),
});

export async function POST(request: Request) {
  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "შეავსეთ მომხმარებელი და პაროლი" }, { status: 400 });
  }
  const user = await authenticate(parsed.data.username, parsed.data.password);
  if (!user) {
    return NextResponse.json({ error: "მომხმარებელი ან პაროლი არასწორია" }, { status: 401 });
  }
  await createSession(user);
  return NextResponse.json({ ok: true, perspective: user.perspective });
}

