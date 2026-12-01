import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { ADMIN_COOKIE, adminSessionToken } from "../lib/admin-auth";
import { USER_COOKIE, createUserToken } from "../lib/user-auth";
import { getSupabaseAdmin } from "../lib/supabase";
import { GET } from "../app/api/ban-dinh-settings/route";
import { PUT as changeSession } from "../app/api/admin/ban-dinh-session/route";

async function main() {
  const client = getSupabaseAdmin();
  const original = client.storage.from;
  let visible = false;
  let adminOnly = true;
  client.storage.from = (() => ({ download: async (path: string) => ({
    data: new Blob([JSON.stringify(path === "data/ban-dinh-session.json" ? { running: false, startedAt: null, endedAt: null } : { visible, adminOnly, banner: "/api/archive/file?path=uploads%2Finvitations%2Ftest.png" })]), error: null
  }), upload: async () => ({ error: null }) })) as unknown as typeof original;
  const request = (cookie = "") => new NextRequest("http://localhost/api/ban-dinh-settings", { headers: { cookie } });
  const user = (code: string) => `${USER_COOKIE}=${createUserToken(code)}`;
  try {
    const startRequest = () => new NextRequest("http://localhost/api/admin/ban-dinh-session", { method: "PUT", headers: { cookie: `${ADMIN_COOKIE}=${adminSessionToken()}`, "Content-Type": "application/json" }, body: JSON.stringify({ action: "start" }) });
    const started = await changeSession(startRequest());
    assert.equal(started.status, 200);
    assert.equal((await started.json()).session.running, true);
    adminOnly = false;
    assert.equal((await changeSession(startRequest())).status, 400);
    adminOnly = true;
    for (const enabled of [false, true]) {
      visible = enabled;
      for (const cookie of [user("ADMIN"), `${ADMIN_COOKIE}=${adminSessionToken()}`]) {
        const response = await GET(request(cookie));
        assert.equal((await response.json()).visible, true);
      }
      for (const cookie of ["", user("TEST_USER"), `${ADMIN_COOKIE}=invalid`]) {
        const result = await (await GET(request(cookie))).json();
        assert.deepEqual(result, { visible: false, banner: "" });
      }
    }
    adminOnly = false;
    for (const enabled of [false, true]) {
      visible = enabled;
      assert.equal((await (await GET(request(user("TEST_USER")))).json()).visible, enabled);
      assert.equal((await (await GET(request(user("ADMIN")))).json()).visible, enabled);
    }
    console.log("PASS: admin-only visibility, both admin sessions, ordinary users, invalid sessions, public and hidden modes");
  } finally { client.storage.from = original; }
}
void main();
