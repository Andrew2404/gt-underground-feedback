import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import type { EvidenceItem } from "@/lib/app-types";
import { feedbackMediaBucket } from "@/lib/server/platform-storage";
import { mutateTask } from "@/lib/server/state-store";

const allowedContexts = new Set(["overview", "fault", "before", "after", "comment"]);
const maxSize = 75 * 1024 * 1024;

export async function POST(request: Request) {
  const user = await getSession();
  if (!user) return NextResponse.json({ error: "სესია დასრულდა" }, { status: 401 });
  if (user.perspective !== "service") return NextResponse.json({ error: "ფაილის ატვირთვის უფლება არ გაქვთ" }, { status: 403 });

  const form = await request.formData();
  const file = form.get("file");
  const taskId = String(form.get("taskId") || "");
  const systemId = String(form.get("systemId") || "") || undefined;
  const context = String(form.get("context") || "overview");
  if (!(file instanceof File) || !taskId || !allowedContexts.has(context)) {
    return NextResponse.json({ error: "ფაილი ან კონტექსტი არასწორია" }, { status: 400 });
  }
  if (!file.type.startsWith("image/") && !file.type.startsWith("video/")) {
    return NextResponse.json({ error: "დაშვებულია მხოლოდ ფოტო ან ვიდეო" }, { status: 400 });
  }
  if (context === "after" && !file.type.startsWith("video/")) {
    return NextResponse.json({ error: "სამუშაოს დასრულებისთვის ვიდეო ჩანაწერია საჭირო" }, { status: 400 });
  }
  if (file.size > maxSize) return NextResponse.json({ error: "ფაილი 75 MB-ზე დიდია" }, { status: 413 });

  const id = randomUUID();
  const safeExtension = path.extname(file.name).replace(/[^.a-zA-Z0-9]/g, "").slice(0, 8);
  const storageKey = `${taskId}/${id}${safeExtension}`;
  const destination = path.join(process.cwd(), ".local", "uploads", storageKey);
  const bytes = await file.arrayBuffer();
  const bucket = feedbackMediaBucket();
  if (bucket) {
    await bucket.put(storageKey, bytes, {
      httpMetadata: { contentType: file.type },
      customMetadata: { taskId, systemId: systemId ?? "", originalName: file.name },
    });
  } else {
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, Buffer.from(bytes));
  }

  const evidence: EvidenceItem = {
    id,
    taskId,
    systemId,
    faultIds: [],
    kind: file.type.startsWith("video/") ? "video" : "photo",
    context: context as EvidenceItem["context"],
    fileName: file.name,
    mimeType: file.type,
    size: file.size,
    storageKey,
    state: "uploaded",
    createdAt: new Date().toISOString(),
    createdBy: user.displayName,
  };

  try {
    const task = await mutateTask(taskId, { type: "attach_evidence", evidence }, user);
    return NextResponse.json({ evidence, task });
  } catch (error) {
    if (bucket) await bucket.delete(storageKey).catch(() => undefined);
    else await unlink(destination).catch(() => undefined);
    return NextResponse.json({ error: error instanceof Error ? error.message : "ატვირთვა ვერ მოხერხდა" }, { status: 400 });
  }
}
