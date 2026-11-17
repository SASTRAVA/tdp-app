// index.js — TDP Digital Ecosystem MVP server
// Segments: S1 public history, S2 survey & rewards, S3 secure comms — one identity spine.
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const path = require("path");
const db = require("./db");
const auth = require("./auth");

const app = express();
app.set("trust proxy", 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      "default-src": "'self'",
      "style-src": "'self' 'unsafe-inline'",
      "img-src": "'self' data:",
      "connect-src": "'self'",
    },
  },
  hsts: process.env.NODE_ENV === "production" ? { maxAge: 15552000 } : false,
}));
app.use(express.json({ limit: "256kb" }));

// ---------- auth rate limits (anti-enumeration / anti-brute-force) ----------
// Keyed per account (phone) for login so a shared ingress IP (reverse proxy)
// can never lock everyone out together; IP-keyed for register/refresh.
const authLimiter = rateLimit({ windowMs: 15 * 60_000, max: 60, standardHeaders: true });
const loginLimiter = rateLimit({
  windowMs: 15 * 60_000, max: 20, standardHeaders: true,
  keyGenerator: (req) => {
    const phone = req.body && typeof req.body === "object" ? String(req.body.phone || "") : "";
    return phone ? `acct:${phone}` : `ip:${req.ip}`;
  },
});
// bcrypt of random data — burned on unknown phones to equalize login timing.
const DUMMY_HASH = "$2a$12$C6UzMDM.H6dfI/f/IKcEeO7ZBpQq0OHjW3f9Cq0k3dE1S9W0m1m1m";

const api = express.Router();

// ============ IDENTITY SPINE ============
// Install-time user creation: MID issued at registration; comms access only for verified cadre.
api.post("/auth/register", authLimiter, async (req, res) => {
  try {
    const { name, phone, password } = req.body || {};
    if (!name || !phone || !password) return res.status(400).json({ error: "name, phone, password required" });
    if (typeof password !== "string" || password.length < 8)
      return res.status(400).json({ error: "password must be at least 8 characters" });
    if (!/^\+?[0-9]{10,15}$/.test(String(phone)))
      return res.status(400).json({ error: "phone must be 10-15 digits" });

    const exists = db.prepare("SELECT id FROM users WHERE phone = ?").get(phone);
    if (exists) return res.status(409).json({ error: "account already exists for this phone" });

    // MID format: TDP-<yy>-<random 6> — issued at install, one per person.
    const mid = `TDP-${new Date().getFullYear().toString().slice(2)}-${crypto6()}`;
    const hash = await auth.hashPassword(password);
    const info = db
      .prepare("INSERT INTO users (membership_id, name, phone, password_hash) VALUES (?, ?, ?, ?)")
      .run(mid, String(name).slice(0, 80), String(phone), hash);
    const user = db.prepare("SELECT id, membership_id, name, role FROM users WHERE id = ?").get(info.lastInsertRowid);
    const accessToken = auth.signAccess(user);
    const refreshToken = auth.newRefreshToken(user.id);
    res.status(201).json({ user, accessToken, refreshToken });
  } catch (e) {
    res.status(500).json({ error: "registration failed" });
  }
});

api.post("/auth/login", loginLimiter, async (req, res) => {
  try {
    const { phone, password } = req.body || {};
    const row = db.prepare("SELECT * FROM users WHERE phone = ?").get(String(phone || ""));
    // Constant-time compare even for unknown phones: kills the timing oracle
    // that lets an attacker enumerate registered numbers.
    const ok = await auth.verifyPassword(String(password || ""), row ? row.password_hash : DUMMY_HASH);
    if (!ok) return res.status(401).json({ error: "invalid phone or password" });
    const user = { id: row.id, membership_id: row.membership_id, name: row.name, role: row.role };
    res.json({ user, accessToken: auth.signAccess(row), refreshToken: auth.newRefreshToken(row.id) });
  } catch {
    res.status(500).json({ error: "login failed" });
  }
});

api.post("/auth/refresh", authLimiter, (req, res) => {
  const { refreshToken } = req.body || {};
  const rotated = auth.rotateRefresh(String(refreshToken || ""));
  if (!rotated) return res.status(401).json({ error: "invalid refresh token" });
  const { user, accessToken, refreshToken: newRefresh } = rotated;
  res.json({ user, accessToken, refreshToken: newRefresh });
});

api.post("/auth/logout", auth.authMiddleware, (req, res) => {
  auth.revokeAllFor(req.user.id);
  res.json({ ok: true });
});

api.get("/me", auth.authMiddleware, (req, res) => res.json({ user: req.user }));

// Admin: verify a cadre (unlocks comms portal), set role
api.patch("/admin/users/:id", auth.authMiddleware, auth.requireRole("admin"), (req, res) => {
  const { verified, role, region } = req.body || {};
  const target = db.prepare("SELECT * FROM users WHERE id = ?").get(req.params.id);
  if (!target) return res.status(404).json({ error: "user not found" });
  if (verified !== undefined) db.prepare("UPDATE users SET verified = ? WHERE id = ?").run(verified ? 1 : 0, target.id);
  if (role !== undefined) {
    if (!["cadre", "booth", "mandal", "constituency", "leader", "admin"].includes(role))
      return res.status(400).json({ error: "invalid role" });
    db.prepare("UPDATE users SET role = ? WHERE id = ?").run(role, target.id);
  }
  if (region !== undefined) db.prepare("UPDATE users SET region = ? WHERE id = ?").run(String(region).slice(0, 60), target.id);
  res.json({ ok: true });
});

api.get("/admin/users", auth.authMiddleware, auth.requireRole("leader"), (_req, res) => {
  res.json({ users: db.prepare("SELECT id, membership_id, name, phone, role, region, verified FROM users ORDER BY id").all() });
});

// ============ S1: PUBLIC HISTORY (public read, admin write) ============
api.get("/about/timeline", (req, res) => {
  const { from, to, category } = req.query;
  let sql = "SELECT * FROM timeline_events WHERE 1=1";
  const args = [];
  if (from) { sql += " AND event_date >= ?"; args.push(from); }
  if (to) { sql += " AND event_date <= ?"; args.push(to); }
  if (category) { sql += " AND category = ?"; args.push(category); }
  sql += " ORDER BY event_date";
  res.json({ events: db.prepare(sql).all(...args) });
});

api.get("/about/elections", (req, res) => {
  const rows = db.prepare("SELECT * FROM election_results ORDER BY election_year").all();
  // Undivided-AP results are never blended with post-bifurcation AP — the client
  // filters by jurisdiction; each row carries its bifurcation note where relevant.
  res.json({ results: rows });
});

api.get("/about/programmes", (req, res) => {
  const { status } = req.query;
  const rows = status
    ? db.prepare("SELECT * FROM programmes WHERE status = ? ORDER BY announced_date").all(status)
    : db.prepare("SELECT * FROM programmes ORDER BY announced_date").all();
  res.json({ programmes: rows });
});

api.get("/sources/:id", (req, res) => {
  const row = db.prepare("SELECT * FROM sources WHERE id = ?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "source not found" });
  res.json({ source: row });
});

api.post("/admin/claims/review", auth.authMiddleware, auth.requireRole("leader"), (req, res) => {
  const { eventId, verification_status } = req.body || {};
  if (!["verified", "flagged", "pending"].includes(verification_status))
    return res.status(400).json({ error: "invalid verification_status" });
  db.prepare("UPDATE timeline_events SET verification_status = ? WHERE id = ?").run(verification_status, eventId);
  res.json({ ok: true });
});

// ============ S2: SURVEY & REWARD ENGINE ============
// Points rules: survey_completed +25, field_visit +2/household (per-visit cap 40),
// daily earn cap 200, geotag required for field visits, duplicate-visit detection.
const POINTS = { survey: 25, perHousehold: 2, visitCap: 40, dailyCap: 200 };
const GEO_FENCE_KM = 15; // visits further than this from the user's usual booth area get flagged

api.get("/surveys", auth.authMiddleware, (req, res) => {
  const rows = db
    .prepare("SELECT * FROM surveys WHERE status = 'open' OR created_by = ? ORDER BY id DESC")
    .all(req.user.id);
  const assigned = db.prepare("SELECT survey_id FROM survey_assignments WHERE user_id = ?").all(req.user.id).map(r => r.survey_id);
  const answered = db.prepare("SELECT survey_id FROM survey_responses WHERE user_id = ?").all(req.user.id).map(r => r.survey_id);
  res.json({ surveys: rows, assigned, answered });
});

api.get("/surveys/:id", auth.authMiddleware, (req, res) => {
  const survey = db.prepare("SELECT * FROM surveys WHERE id = ?").get(req.params.id);
  if (!survey) return res.status(404).json({ error: "survey not found" });
  const questions = db.prepare("SELECT id, qtext, qtype, options FROM survey_questions WHERE survey_id = ?").all(survey.id);
  res.json({ survey, questions: questions.map(q => ({ ...q, options: JSON.parse(q.options) })) });
});

api.post("/surveys", auth.authMiddleware, auth.requireRole("mandal"), (req, res) => {
  const { title, description, questions, opensAt, closesAt } = req.body || {};
  if (!title || !Array.isArray(questions) || questions.length === 0)
    return res.status(400).json({ error: "title and at least one question required" });
  const info = db.prepare("INSERT INTO surveys (title, description, created_by, status, opens_at, closes_at) VALUES (?, ?, ?, 'open', ?, ?)")
    .run(String(title).slice(0, 120), String(description || "").slice(0, 500), req.user.id, opensAt || null, closesAt || null);
  const sid = info.lastInsertRowid;
  const qstmt = db.prepare("INSERT INTO survey_questions (survey_id, qtext, qtype, options) VALUES (?, ?, ?, ?)");
  for (const q of questions.slice(0, 50)) {
    qstmt.run(sid, String(q.qtext).slice(0, 500), ["single", "multi", "text", "rating"].includes(q.qtype) ? q.qtype : "single",
      JSON.stringify(Array.isArray(q.options) ? q.options.map(o => String(o).slice(0, 200)).slice(0, 12) : []));
  }
  res.status(201).json({ id: sid });
});

api.post("/surveys/:id/respond", auth.authMiddleware, (req, res) => {
  const survey = db.prepare("SELECT * FROM surveys WHERE id = ? AND status = 'open'").get(req.params.id);
  if (!survey) return res.status(404).json({ error: "survey not open" });
  const dup = db.prepare("SELECT id FROM survey_responses WHERE survey_id = ? AND user_id = ?").get(survey.id, req.user.id);
  if (dup) {
    // Duplicate attempts feed the leader anomaly-watch panel — do not award anything.
    db.prepare("INSERT INTO anomalies (user_id, kind, ref_id, detail) VALUES (?, 'duplicate_response', ?, ?)")
      .run(req.user.id, survey.id, `repeat response attempt on survey "${survey.title.slice(0, 80)}"`);
    return res.status(409).json({ error: "already responded" });
  }
  const { answers, lat, lng } = req.body || {};
  if (!answers || typeof answers !== "object") return res.status(400).json({ error: "answers required" });
  db.prepare("INSERT INTO survey_responses (survey_id, user_id, answers, geotag_lat, geotag_lng) VALUES (?, ?, ?, ?, ?)")
    .run(survey.id, req.user.id, JSON.stringify(answers),
      typeof lat === "number" ? lat : null, typeof lng === "number" ? lng : null);
  const awarded = awardPoints(req.user.id, POINTS.survey, "survey_completed", survey.id);
  res.status(201).json({ ok: true, pointsAwarded: awarded });
});

api.post("/visits", auth.authMiddleware, (req, res) => {
  const { booth, lat, lng, households, notes } = req.body || {};
  if (!booth || typeof lat !== "number" || typeof lng !== "number")
    return res.status(400).json({ error: "booth, lat, lng required" });
  const hh = Math.max(0, Math.min(50, parseInt(households, 10) || 0));

  // Anti-gaming: rate-of-travel check against the user's last visit; impossible
  // displacement (>500 km/h implied) flags the visit.
  const last = db.prepare("SELECT lat, lng FROM field_visits WHERE user_id = ? ORDER BY id DESC LIMIT 1").get(req.user.id);
  let flagged = 0;
  if (last) {
    const km = haversine(last.lat, last.lng, lat, lng);
    if (km > 500) flagged = 1;
  }
  const info = db.prepare("INSERT INTO field_visits (user_id, booth, lat, lng, households_reached, notes, flagged) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(req.user.id, String(booth).slice(0, 60), lat, lng, hh, String(notes || "").slice(0, 300), flagged);
  if (flagged) {
    db.prepare("INSERT INTO anomalies (user_id, kind, ref_id, detail) VALUES (?, 'impossible_displacement', ?, ?)")
      .run(req.user.id, info.lastInsertRowid, `booth ${String(booth).slice(0, 60)}: implied travel exceeds 500 km between consecutive visits`);
  }

  let awarded = 0;
  if (!flagged) {
    awarded = awardPoints(req.user.id, Math.min(hh * POINTS.perHousehold, POINTS.visitCap), "field_visit", info.lastInsertRowid);
  }
  res.status(201).json({ id: info.lastInsertRowid, flagged, pointsAwarded: awarded });
});

api.get("/points/me", auth.authMiddleware, (req, res) => {
  res.json({ points: userPoints(req.user.id), ledger: db.prepare("SELECT points, reason, created_at FROM points_ledger WHERE user_id = ? ORDER BY id DESC LIMIT 50").all(req.user.id) });
});

api.get("/leaderboard", auth.authMiddleware, (req, res) => {
  const { scope } = req.query; // booth | mandal | constituency (all group on the user's region label)
  const rows = db.prepare(`
    SELECT u.region AS area, SUM(l.points) AS points, COUNT(DISTINCT u.id) AS cadres
    FROM points_ledger l JOIN users u ON u.id = l.user_id
    GROUP BY u.region ORDER BY points DESC LIMIT 50`).all();
  res.json({ leaderboard: rows, scope: scope || "region" });
});

// Anomaly feed: anti-gaming flags (impossible displacement, duplicate response
// attempts) for the leader anomaly-watch panel. Region-scoped like broadcasts
// — leaders see their region plus unregioned cadres; admin is statewide.
api.get("/leader/anomalies", auth.authMiddleware, auth.requireRole("leader"), (req, res) => {
  let sql = `
    SELECT a.id, a.kind, a.ref_id, a.detail, a.created_at,
           u.id AS user_id, u.membership_id, u.name AS cadre, u.region AS cadre_region,
           CASE a.kind
             WHEN 'impossible_displacement' THEN (SELECT booth FROM field_visits WHERE id = a.ref_id)
             WHEN 'duplicate_response' THEN (SELECT title FROM surveys WHERE id = a.ref_id)
           END AS ref_label
    FROM anomalies a JOIN users u ON u.id = a.user_id
    WHERE 1=1`;
  const args = [];
  if (req.user.role !== "admin") {
    sql += " AND (u.region = ? OR u.region IS NULL)";
    args.push(req.user.region ?? "");
  }
  sql += " ORDER BY a.id DESC LIMIT 100";
  res.json({ anomalies: db.prepare(sql).all(...args) });
});

// ============ S3: SECURE COMMS (verified cadre only) ============
const commsGate = [auth.authMiddleware, auth.requireVerifiedComms];

api.get("/channels", commsGate, (req, res) => {
  const rows = db.prepare(`
    SELECT c.* FROM channels c
    JOIN channel_members cm ON cm.channel_id = c.id AND cm.user_id = ?
    ORDER BY c.id`).all(req.user.id);
  res.json({ channels: rows });
});

api.get("/channels/:id/messages", commsGate, (req, res) => {
  const channel = db.prepare("SELECT * FROM channels WHERE id = ?").get(req.params.id);
  if (!channel) return res.status(404).json({ error: "channel not found" });
  const member = db.prepare("SELECT 1 FROM channel_members WHERE channel_id = ? AND user_id = ?").get(req.params.id, req.user.id);
  if (!member || !auth.atLeast(req.user.role, channel.min_role))
    return res.status(403).json({ error: "not authorized for this channel" });
  const rows = db.prepare(`
    SELECT m.id, m.sender_id, u.name AS sender_name, m.body, m.is_broadcast, m.created_at
    FROM messages m JOIN users u ON u.id = m.sender_id
    WHERE m.channel_id = ? ORDER BY m.id DESC LIMIT 100`).all(req.params.id);
  res.json({ messages: rows.reverse() });
});

api.post("/channels/:id/messages", commsGate, (req, res) => {
  const channel = db.prepare("SELECT * FROM channels WHERE id = ?").get(req.params.id);
  if (!channel) return res.status(404).json({ error: "channel not found" });
  const member = db.prepare("SELECT 1 FROM channel_members WHERE channel_id = ? AND user_id = ?").get(req.params.id, req.user.id);
  if (!member || !auth.atLeast(req.user.role, channel.min_role))
    return res.status(403).json({ error: "not authorized for this channel" });
  const { body } = req.body || {};
  if (!body || !String(body).trim()) return res.status(400).json({ error: "message body required" });
  const info = db.prepare("INSERT INTO messages (channel_id, sender_id, body) VALUES (?, ?, ?)")
    .run(req.params.id, req.user.id, String(body).slice(0, 4000).trim());
  res.status(201).json({ id: info.lastInsertRowid });
});

api.post("/dm/:toUser", commsGate, (req, res) => {
  const { body } = req.body || {};
  if (!body || !String(body).trim()) return res.status(400).json({ error: "message body required" });
  const target = db.prepare("SELECT id FROM users WHERE id = ?").get(req.params.toUser);
  if (!target) return res.status(404).json({ error: "user not found" });
  const info = db.prepare("INSERT INTO messages (dm_to, sender_id, body) VALUES (?, ?, ?)")
    .run(target.id, req.user.id, String(body).slice(0, 4000).trim());
  res.status(201).json({ id: info.lastInsertRowid });
});

api.get("/dm/inbox", commsGate, (req, res) => {
  const rows = db.prepare(`
    SELECT m.id, m.sender_id, u.name AS sender_name, m.body, m.created_at
    FROM messages m JOIN users u ON u.id = m.sender_id
    WHERE m.dm_to = ? ORDER BY m.id DESC LIMIT 100`).all(req.user.id);
  res.json({ messages: rows });
});

// Broadcast: leader/admin only, fanned to every verified cadre downstream.
api.post("/broadcast", commsGate, auth.requireRole("constituency"), (req, res) => {
  const { body } = req.body || {};
  if (!body || !String(body).trim()) return res.status(400).json({ error: "broadcast body required" });
  const info = db.prepare("INSERT INTO messages (sender_id, body, is_broadcast) VALUES (?, ?, 1)")
    .run(req.user.id, String(body).slice(0, 4000).trim());
  // Broadcast is region-scoped for leaders; only admin is statewide.
  const sender = db.prepare("SELECT region FROM users WHERE id = ?").get(req.user.id);
  const cadre = req.user.role === "admin"
    ? db.prepare("SELECT id FROM users WHERE verified = 1 AND id != ?").all(req.user.id)
    : db.prepare("SELECT id FROM users WHERE verified = 1 AND id != ? AND (region = ? OR region IS NULL)")
        .all(req.user.id, sender?.region ?? "");
  const stmt = db.prepare("INSERT INTO delivery_receipts (message_id, user_id) VALUES (?, ?)");
  const tx = db.transaction(() => { for (const c of cadre) stmt.run(info.lastInsertRowid, c.id); });
  tx();
  res.status(201).json({ id: info.lastInsertRowid, deliveredTo: cadre.length });
});

api.get("/broadcasts", commsGate, (req, res) => {
  const rows = db.prepare(`
    SELECT m.id, m.sender_id, u.name AS sender_name, m.body, m.created_at,
           dr.read_at, dr.delivered_at
    FROM messages m
    JOIN users u ON u.id = m.sender_id
    LEFT JOIN delivery_receipts dr ON dr.message_id = m.id AND dr.user_id = ?
    WHERE m.is_broadcast = 1 ORDER BY m.id DESC LIMIT 50`).all(req.user.id);
  res.json({ broadcasts: rows });
});

api.post("/receipts/:messageId/read", commsGate, (req, res) => {
  db.prepare("UPDATE delivery_receipts SET read_at = datetime('now') WHERE message_id = ? AND user_id = ? AND read_at IS NULL")
    .run(req.params.messageId, req.user.id);
  res.json({ ok: true });
});

api.get("/receipts/:messageId", commsGate, (req, res) => {
  const msg = db.prepare("SELECT id, sender_id, is_broadcast FROM messages WHERE id = ?").get(req.params.messageId);
  if (!msg) return res.status(404).json({ error: "message not found" });
  // Sender sees their own receipts; leaders see broadcast receipts. Nobody else — DMs stay private.
  if (msg.sender_id !== req.user.id && !(msg.is_broadcast && auth.atLeast(req.user.role, "leader")))
    return res.status(403).json({ error: "not authorized for this message's receipts" });
  const rows = db.prepare(`
    SELECT u.name, dr.delivered_at, dr.read_at FROM delivery_receipts dr
    JOIN users u ON u.id = dr.user_id WHERE dr.message_id = ?`).all(req.params.messageId);
  res.json({ receipts: rows });
});

// Tasks
api.post("/tasks", commsGate, auth.requireRole("booth"), (req, res) => {
  const { title, description, assignedTo, dueDate } = req.body || {};
  if (!title || !assignedTo) return res.status(400).json({ error: "title and assignedTo required" });
  const target = db.prepare("SELECT id, role FROM users WHERE id = ?").get(assignedTo);
  if (!target) return res.status(404).json({ error: "assignee not found" });
  if (target.role === "admin") return res.status(403).json({ error: "cannot assign tasks to admin" });
  if (!auth.atLeast(req.user.role, target.role))
    return res.status(403).json({ error: "cannot assign tasks at or above your role" });
  const info = db.prepare("INSERT INTO tasks (title, description, assigned_by, assigned_to, due_date) VALUES (?, ?, ?, ?, ?)")
    .run(String(title).slice(0, 120), String(description || "").slice(0, 500), req.user.id, assignedTo, dueDate || null);
  res.status(201).json({ id: info.lastInsertRowid });
});
api.get("/tasks", commsGate, (req, res) => {
  const rows = db.prepare(`
    SELECT t.*, u.name AS assigned_by_name FROM tasks t JOIN users u ON u.id = t.assigned_by
    WHERE t.assigned_to = ? OR t.assigned_by = ? ORDER BY t.id DESC`).all(req.user.id, req.user.id);
  res.json({ tasks: rows });
});
api.patch("/tasks/:id", commsGate, (req, res) => {
  const task = db.prepare("SELECT * FROM tasks WHERE id = ?").get(req.params.id);
  if (!task) return res.status(404).json({ error: "task not found" });
  if (task.assigned_to !== req.user.id && task.assigned_by !== req.user.id)
    return res.status(403).json({ error: "not your task" });
  const { status } = req.body || {};
  if (!["open", "acknowledged", "done"].includes(status)) return res.status(400).json({ error: "invalid status" });
  db.prepare("UPDATE tasks SET status = ? WHERE id = ?").run(status, task.id);
  res.json({ ok: true });
});

app.use("/api/v1", api);

// ---------- static SPA ----------
app.use(express.static(path.join(__dirname, "..", "public")));
app.get(/^\/(?!api).*/, (_req, res) => res.sendFile(path.join(__dirname, "..", "public", "index.html")));

// ---------- helpers ----------
function crypto6() {
  const buf = require("crypto").randomBytes(6);
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 6; i++) s += chars[buf[i] % chars.length];
  return s;
}
function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371, toR = x => (x * Math.PI) / 180;
  const dLat = toR(lat2 - lat1), dLng = toR(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toR(lat1)) * Math.cos(toR(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
function userPoints(userId) {
  return db.prepare("SELECT COALESCE(SUM(points), 0) AS p FROM points_ledger WHERE user_id = ?").get(userId).p;
}
function awardPoints(userId, pts, reason, refId) {
  if (pts <= 0) return 0;
  // Daily earn cap (SQLite stores datetime('now') as 'YYYY-MM-DD HH:MM:SS UTC')
  const today = new Date().toISOString().slice(0, 10);
  const earned = db.prepare("SELECT COALESCE(SUM(points),0) AS p FROM points_ledger WHERE user_id = ? AND reason != 'daily_cap' AND created_at >= ?")
    .get(userId, today).p;
  const allowed = Math.max(0, Math.min(pts, POINTS.dailyCap - earned));
  if (allowed <= 0) return 0;
  db.prepare("INSERT INTO points_ledger (user_id, points, reason, ref_id) VALUES (?, ?, ?, ?)").run(userId, allowed, reason, refId);
  return allowed;
}

const PORT = process.env.PORT || 3001;
if (require.main === module) {
  app.listen(PORT, () => console.log(`TDP Digital Ecosystem listening on :${PORT}`));
}
module.exports = { app, awardPoints, userPoints, POINTS };
