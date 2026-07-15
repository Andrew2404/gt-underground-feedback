import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { feedbackMediaBucket } from "@/lib/server/platform-storage";
import { readState } from "@/lib/server/state-store";

export async function GET(request: Request, context: { params: Promise<{ evidenceId: string }> }) {
  if (!(await getSession())) return NextResponse.json({ error: "სესია დასრულდა" }, { status: 401 });
  const { evidenceId } = await context.params;
  const evidence = (await readState()).tasks.flatMap((task) => task.evidence).find((item) => item.id === evidenceId);
  if (!evidence || evidence.storageKey.startsWith("demo/")) return NextResponse.json({ error: "ფაილი ვერ მოიძებნა" }, { status: 404 });
  const bucket = feedbackMediaBucket();
  if (bucket) {
    const metadata = await bucket.head(evidence.storageKey);
    if (!metadata) return NextResponse.json({ error: "ფაილი ვერ მოიძებნა" }, { status: 404 });
    const requestedRange = request.headers.get("range")?.match(/^bytes=(\d+)-(\d*)$/);
    const start = requestedRange ? Number(requestedRange[1]) : 0;
    const end = requestedRange
      ? Math.min(requestedRange[2] ? Number(requestedRange[2]) : metadata.size - 1, metadata.size - 1)
      : metadata.size - 1;
    if (requestedRange && (start < 0 || start >= metadata.size || end < start)) {
      return new NextResponse(null, { status: 416, headers: { "content-range": `bytes */${metadata.size}` } });
    }
    const object = await bucket.get(evidence.storageKey, requestedRange ? { range: { offset: start, length: end - start + 1 } } : undefined);
    if (!object) return NextResponse.json({ error: "ფაილი ვერ მოიძებნა" }, { status: 404 });
    return new NextResponse(object.body, {
      status: requestedRange ? 206 : 200,
      headers: {
        "content-type": evidence.mimeType,
        "content-length": String(requestedRange ? end - start + 1 : metadata.size),
        "accept-ranges": "bytes",
        ...(requestedRange ? { "content-range": `bytes ${start}-${end}/${metadata.size}` } : {}),
        "cache-control": "private, max-age=3600",
        "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(evidence.fileName)}`,
      },
    });
  }
  try {
    const buffer = await readFile(path.join(process.cwd(), ".local", "uploads", evidence.storageKey));
    return new NextResponse(buffer, {
      headers: {
        "content-type": evidence.mimeType,
        "content-length": String(buffer.length),
        "cache-control": "private, max-age=3600",
        "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(evidence.fileName)}`,
      },
    });
  } catch {
    return NextResponse.json({ error: "ფაილი ვერ მოიძებნა" }, { status: 404 });
  }
}
