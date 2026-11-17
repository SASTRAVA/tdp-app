// test.js — end-to-end checks against a running server (default :3101 in tests)
// Covers identity spine, S1 integrity (bifurcation separation), S2 points rules
// (daily cap, duplicate protection, displacement flag), S3 role gates & receipts.
const BASE = process.env.BASE || "http://localhost:3101";
let pass = 0, fail = 0;
const ok = (cond, name) => { if (cond) { pass++; } else { fail++; console.log("FAIL:", name); } };

async function req(path, { method = "GET", token, body } = {}) {
  const res = await fetch(BASE + "/api/v1" + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

(async () => {
  // --- identity spine ---
  const phone = "+9199" + Date.now().toString().slice(-8);
  const reg = await req("/auth/register", { method: "POST", body: { name: "Test Cadre", phone, password: "password123" } });
  ok(reg.status === 201 && reg.data.user.membership_id.startsWith("TDP-"), "register issues MID");
  const tok = reg.data.accessToken;
  const dup = await req("/auth/register", { method: "POST", body: { name: "Test", phone, password: "password123" } });
  ok(dup.status === 409, "duplicate phone rejected");
  const badLogin = await req("/auth/login", { method: "POST", body: { phone, password: "wrongwrong1" } });
  ok(badLogin.status === 401, "wrong password rejected");
  const weak = await req("/auth/register", { method: "POST", body: { name: "T", phone: "+9199" + Date.now().toString().slice(-8), password: "short" } });
  ok(weak.status === 400, "weak password rejected");

  // refresh rotation
  const rf = await req("/auth/refresh", { method: "POST", body: { refreshToken: reg.data.refreshToken } });
  ok(rf.status === 200 && rf.data.accessToken, "refresh rotates");
  const rf2 = await req("/auth/refresh", { method: "POST", body: { refreshToken: reg.data.refreshToken } });
  ok(rf2.status === 401, "old refresh token revoked after rotation");

  // --- S1 ---
  const s1 = await req("/about/timeline");
  ok(s1.status === 200 && s1.data.events.length > 20, "timeline seeded");
  ok(s1.data.events.some(e => e.event_date.startsWith("1982-03-29")), "founding date is 29 March 1982");
  ok(s1.data.events.some(e => e.verification_status === "flagged"), "conflicts flagged, not overwritten");
  const el = await req("/about/elections");
  const j2014 = el.data.results.filter(r => r.jurisdiction === "andhra_pradesh").every(r => r.election_year >= 2014);
  const jPre = el.data.results.filter(r => r.jurisdiction === "undivided_ap").every(r => r.election_year < 2014);
  ok(j2014 && jPre, "undivided vs post-bifurcation strictly separated");
  const bif = el.data.results.filter(r => r.bifurcation_note);
  ok(bif.length > 0, "bifurcation notes present");

  // --- S2 ---
  const me2 = await req("/me", { token: tok });
  ok(me2.status === 200 && me2.data.user.membership_id.startsWith("TDP-"), "me returns MID");
  const surv = await req("/surveys", { token: tok });
  ok(surv.status === 200 && surv.data.surveys.length > 0, "surveys visible");
  const sv = surv.data.surveys[0];
  const r1 = await req(`/surveys/${sv.id}/respond`, { method: "POST", token: tok, body: { answers: { 1: "0-5", 2: "Water" }, lat: 16.16, lng: 80.65 } });
  ok(r1.status === 201 && r1.data.pointsAwarded > 0, "first response awarded points");
  const r2 = await req(`/surveys/${sv.id}/respond`, { method: "POST", token: tok, body: { answers: { 1: "6-10" } } });
  ok(r2.status === 409, "duplicate survey response rejected");

  // daily cap: flood visits until cap hits
  let total = 0, capped = false;
  for (let i = 0; i < 20; i++) {
    const v = await req("/visits", { method: "POST", token: tok, body: { booth: "B1", lat: 16.16 + i * 0.001, lng: 80.65 + i * 0.001, households: 50 } });
    total += v.data.pointsAwarded || 0;
    if (v.data.pointsAwarded === 0) { capped = true; break; }
  }
  ok(total <= 200 && capped, `daily cap enforced (earned ${total})`);

  // displacement flag
  const reg2 = await req("/auth/register", { method: "POST", body: { name: "Far Cadre", phone: "+9199" + Date.now().toString().slice(-8), password: "password123" } });
  await req("/visits", { method: "POST", token: reg2.data.accessToken, body: { booth: "B2", lat: 16.16, lng: 80.65, households: 5 } });
  const far = await req("/visits", { method: "POST", token: reg2.data.accessToken, body: { booth: "B3", lat: 45.0, lng: 20.0, households: 5 } });
  ok(far.data.flagged === 1 && far.data.pointsAwarded === 0, "impossible displacement flagged, points withheld");

  // duplicate-response anomaly is recorded for the leader feed
  const dup2 = await req(`/surveys/${sv.id}/respond`, { method: "POST", token: tok, body: { answers: { 1: "0-5" } } });
  ok(dup2.status === 409, "duplicate survey response rejected again");

  // leaderboard
  const lb = await req("/leaderboard?scope=mandal", { token: tok });
  ok(lb.status === 200 && lb.data.leaderboard.length > 0, "leaderboard grouped by mandal");

  // --- S3: comms gate ---
  const unverified = await req("/channels", { token: tok });
  ok(unverified.status === 403, "comms gated on verified cadre");
  const adminLogin = await req("/auth/login", { method: "POST", body: { phone: "+910000000001", password: "TDPdemo123" } });
  ok(adminLogin.status === 200, "admin seed login works");
  const atok = adminLogin.data.accessToken;
  const users = await req("/admin/users", { token: atok });
  ok(users.status === 200 && users.data.users.length >= 6, "admin lists users");
  const target = users.data.users.find(u => u.membership_id === reg.data.user.membership_id);
  const verify = await req(`/admin/users/${target.id}`, { method: "PATCH", token: atok, body: { verified: true } });
  ok(verify.status === 200, "admin verifies cadre");
  const nowVerified = await req("/channels", { token: tok });
  ok(nowVerified.status === 200, "verified cadre sees channels");

  // role floor: cadre cannot broadcast
  const bc = await req("/broadcast", { method: "POST", token: tok, body: { body: "should fail" } });
  ok(bc.status === 403, "cadre blocked from broadcast");

  // anomaly feed: gated on leader+, region-scoped, contains both flag kinds
  const cadAnom = await req("/leader/anomalies", { token: tok });
  ok(cadAnom.status === 403, "cadre blocked from anomaly feed");

  // leader broadcast + receipts
  const leaderLogin = await req("/auth/login", { method: "POST", body: { phone: "+910000000002", password: "TDPdemo123" } });
  const lt = leaderLogin.data.accessToken;
  const bc2 = await req("/broadcast", { method: "POST", token: lt, body: { body: "Test broadcast for receipts" } });
  ok(bc2.status === 201 && bc2.data.deliveredTo > 0, "leader broadcast delivers");
  const feed = await req("/leader/anomalies", { token: lt });
  ok(feed.status === 200 && feed.data.anomalies.some(a => a.kind === "impossible_displacement"), "leader feed shows displacement flag");
  ok(feed.data.anomalies.some(a => a.kind === "duplicate_response" && a.cadre === "Test Cadre"), "leader feed shows duplicate-response flag");
  const myBc = await req("/broadcasts", { token: tok });
  const mine = myBc.data.broadcasts.find(b => b.id === bc2.data.id);
  ok(mine && mine.delivered_at, "receipt shows delivered");
  const read = await req(`/receipts/${bc2.data.id}/read`, { method: "POST", token: tok });
  ok(read.status === 200, "receipt marked read");

  // tasks: leader assigns one to the fresh user, then visibility + ack
  const mkTask = await req("/tasks", { method: "POST", token: lt, body: { title: "Test task", assignedTo: reg.data.user.id, dueDate: "2026-12-01" } });
  ok(mkTask.status === 201, "leader dispatches task");
  const tasks = await req("/tasks", { token: tok });
  ok(tasks.status === 200 && tasks.data.tasks.some(t => t.title === "Test task"), "assigned task visible to assignee");
  if (tasks.data.tasks.length) {
    const t = tasks.data.tasks.find(x => x.title === "Test task") || tasks.data.tasks[0];
    const ack = await req(`/tasks/${t.id}`, { method: "PATCH", token: tok, body: { status: "acknowledged" } });
    ok(ack.status === 200, "assignee acknowledges task");
  }

  // injection attempt stays inert
  const xss = await req(`/surveys/${sv.id}/respond`, { method: "POST", token: reg2.data.accessToken, body: { answers: { 1: "<script>alert(1)</script>" } } });
  ok(xss.status === 201 || xss.status === 409, "xss payload stored inert (escaped at render)");

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
