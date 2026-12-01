import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { NextRequest } from "next/server";
import { getSupabaseAdmin } from "../lib/supabase";
import { getAdvisorAvatars } from "../lib/advisor-avatars";
import { ADMIN_COOKIE, adminSessionToken } from "../lib/admin-auth";
import { USER_COOKIE, createUserToken } from "../lib/user-auth";
import { banDinhRanks } from "../lib/ban-dinh";
import { GET as getReports } from "../app/api/admin/ban-dinh-reports/route";
import { PUT as changeSession } from "../app/api/admin/ban-dinh-session/route";
import { PUT as register } from "../app/api/ban-dinh/route";

async function main() {
  const adminCookie = `${ADMIN_COOKIE}=${adminSessionToken()}`;
  const request = (path: string, body?: unknown, code?: string) => new NextRequest(`http://localhost:3000/api/${path}`, { method: body ? "PUT" : "GET", headers: { cookie: `${adminCookie}${code ? `; ${USER_COOKIE}=${createUserToken(code)}` : ""}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const checked = async (response: Response) => { const data = await response.json(); if (!response.ok) throw new Error(JSON.stringify(data)); return data; };
  const before = await checked(await getReports(request("admin/ban-dinh-reports")));
  const existing = new Set(before.rows.map((r: { advisorCode: string }) => r.advisorCode));
  const { data, error } = await getSupabaseAdmin().from("authorized_users").select("advisor_code,full_name,group_name").eq("is_active", true).limit(10000);
  if (error) throw error;
  const candidates = (data || []).filter(u => u.full_name?.trim() && u.group_name?.trim() && u.advisor_code !== "ADMIN" && !existing.has(u.advisor_code));
  for (let i = candidates.length - 1; i > 0; i--) { const j = randomInt(i + 1); [candidates[i], candidates[j]] = [candidates[j], candidates[i]]; }
  const avatarOnly = process.argv.includes("--avatar-only");
  const avatars = avatarOnly ? await getAdvisorAvatars() : new Map<string, string>();
  const users: typeof candidates = [];
  if (avatarOnly) {
    for (let offset = 0; offset < candidates.length && users.length < 20; offset += 10) {
      const batch = candidates.slice(offset, offset + 10);
      const results = await Promise.allSettled(batch.map(async user => {
        const url = avatars.get(user.advisor_code.trim().toUpperCase());
        if (!url) return null;
        const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
        const valid = response.ok && response.headers.get("content-type")?.startsWith("image/") && (await response.arrayBuffer()).byteLength > 0;
        return valid ? user : null;
      }));
      for (const result of results) if (result.status === "fulfilled" && result.value && users.length < 20) users.push(result.value);
    }
  } else users.push(...candidates.slice(0, 20));
  assert.equal(users.length, 20, "Need 20 unregistered active users with named groups");
  await mkdir("outputs/ban-dinh-test", { recursive: true });
  const path = `outputs/ban-dinh-test/sao-viet-${avatarOnly ? "avatars-" : ""}${Date.now()}.json`;
  const entries: Record<string, unknown>[] = [];
  const persist = () => writeFile(path, JSON.stringify({ originalSession: before.session, entries }, null, 2));
  await persist();
  let started = false;
  try {
    if (!before.session.running) { await checked(await changeSession(request("admin/ban-dinh-session", { action: "start" }))); started = true; }
    let previous = 0;
    for (const [index, user] of users.entries()) {
      const plannedInterval = index ? randomInt(1000, 2001) : 0;
      if (index) await new Promise(resolve => setTimeout(resolve, Math.max(0, previous + plannedInterval - Date.now())));
      const start = Date.now();
      const intervalMs = index ? start - previous : null;
      previous = start;
      const value = { revenueTarget: randomInt(5, 51) * 10, starRank: banDinhRanks[randomInt(3)] };
      const result = await checked(await register(request("ban-dinh", value, user.advisor_code)));
      entries.push({ ...result.entry, advisorName: user.full_name, groupName: user.group_name, ...(avatarOnly ? { avatarUrl: avatars.get(user.advisor_code.trim().toUpperCase()) } : {}), intervalMs, plannedInterval, requestStartedAt: new Date(start).toISOString() });
      await persist();
      console.log(`${index + 1}/20 | ${user.full_name} | ${user.group_name} | ${value.revenueTarget} | ${value.starRank} | interval ${intervalMs ?? 0}ms`);
    }
  } finally {
    if (started) await checked(await changeSession(request("admin/ban-dinh-session", { action: "end" })));
  }
  const after = await checked(await getReports(request("admin/ban-dinh-reports")));
  assert.equal(after.rows.length, before.rows.length + 20);
  for (const entry of entries) {
    const saved = after.rows.find((r: { advisorCode: string }) => r.advisorCode === entry.advisorCode);
    assert.equal(saved.groupName, entry.groupName);
    assert.equal(saved.revenueTarget, entry.revenueTarget);
    assert.equal(saved.starRank, entry.starRank);
    if (avatarOnly) assert.equal(saved.avatarUrl, entry.avatarUrl);
  }
  console.log(JSON.stringify({ passed: true, added: entries.length, addedRevenue: entries.reduce((sum, row) => sum + Number(row.revenueTarget), 0), ranks: Object.fromEntries(banDinhRanks.map(rank => [rank, entries.filter(row => row.starRank === rank).length])), manifest: path }));
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
