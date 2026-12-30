import { NextRequest, NextResponse } from "next/server";
import { latestBc02 } from "@/lib/bc02";
import { userCodeFromRequest } from "@/lib/user-auth";

export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "private, no-store" };
  if (!userCodeFromRequest(request)) return NextResponse.json(null, { status: 401, headers });
  const upload = await latestBc02();
  if (!upload) return NextResponse.json(null, { status: 503, headers });
  return NextResponse.json({ ...upload, ageMs: Date.now() - Date.parse(upload.uploadedAt) }, { headers });
}
