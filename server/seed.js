// seed.js — demo/seed data for the TDP Digital Ecosystem MVP.
// Runs after the dataset extraction lands; adds users, channels, surveys so the
// app is reviewable end to end. Safe to re-run: wipes and reseeds demo content.
const db = require("./db");
const auth = require("./auth");
const fs = require("fs");
const path = require("path");

async function main() {
  // ---- load the S1 history dataset (extracted from the verified compilation) ----
  const dataPath = path.join(__dirname, "..", "data", "history.json");
  if (fs.existsSync(dataPath)) {
    const d = JSON.parse(fs.readFileSync(dataPath, "utf8"));
    db.prepare("DELETE FROM timeline_events").run();
    db.prepare("DELETE FROM election_results").run();
    db.prepare("DELETE FROM programmes").run();
    db.prepare("DELETE FROM sources").run();
    const sSrc = db.prepare("INSERT INTO sources (id, publisher, source_title, publication_date, url, reliability_note) VALUES (?, ?, ?, ?, ?, ?)");
    for (const s of d.sources || []) sSrc.run(s.id, s.publisher, s.source_title, s.publication_date || null, s.url || null, s.reliability_note || null);
    const sEv = db.prepare("INSERT INTO timeline_events (title, event_date, end_date, category, summary, source_ids, verification_status) VALUES (?, ?, ?, ?, ?, ?, ?)");
    for (const e of d.timeline || []) sEv.run(e.title, e.event_date, e.end_date || null, e.category, e.summary, JSON.stringify(e.source_ids || []), e.verification_status || "verified");
    const sEl = db.prepare("INSERT INTO election_results (election_year, election_type, jurisdiction, total_seats, seats_won, vote_share, source_id, bifurcation_note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    for (const e of d.elections || []) sEl.run(e.election_year, e.election_type || "assembly", e.jurisdiction, e.total_seats, e.seats_won, e.vote_share || null, e.source_id || null, e.bifurcation_note || null);
    const sPg = db.prepare("INSERT INTO programmes (name, description, announced_date, go_number, beneficiary_group, benefit_amount, status, as_of_date, source_ids) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
    for (const p of d.programmes || []) sPg.run(p.name, p.description || null, p.announced_date || null, p.go_number || null, p.beneficiary_group || null, p.benefit_amount || null, p.status || "announced", p.as_of_date || null, JSON.stringify(p.source_ids || []));
    console.log(`S1 dataset seeded: ${(d.timeline || []).length} events, ${(d.elections || []).length} elections, ${(d.programmes || []).length} programmes, ${(d.sources || []).length} sources`);
  } else {
    console.log("data/history.json not found yet — run the extractor, then re-seed");
  }

  // ---- demo users (review harness) ----
  db.pragma("foreign_keys = OFF");
  for (const t of ["points_ledger", "field_visits", "survey_questions", "surveys", "messages", "receipts", "tasks", "refresh_tokens", "channels", "users"]) {
    try { db.prepare(`DELETE FROM ${t}`).run(); } catch {}
  }
  db.pragma("foreign_keys = ON");
  db.prepare("DELETE FROM users").run();
  db.prepare("DELETE FROM channels").run();
  db.prepare("DELETE FROM surveys").run();
  db.prepare("DELETE FROM points_ledger").run();
  db.prepare("DELETE FROM field_visits").run();

  const mkUser = async (name, phone, role, region, verified) => {
    const hash = await auth.hashPassword("TDPdemo123");
    const mid = `TDP-26-${Math.random().toString(36).slice(2, 8).toUpperCase().replace(/[0O1]/g, "X")}`;
    const info = db.prepare("INSERT INTO users (membership_id, name, phone, password_hash, role, region, verified) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(mid, name, phone, hash, role, region, verified ? 1 : 0);
    return info.lastInsertRowid;
  };

  const admin = await mkUser("SASTRAVA Admin", "+910000000001", "admin", "State HQ", 1);
  const leader = await mkUser("N. Lakshminarayana", "+910000000002", "leader", "State HQ", 1);
  const con = await mkUser("K. Ravindra", "+910000000003", "constituency", "Guntur West", 1);
  const man = await mkUser("P. Suresh", "+910000000004", "mandal", "Tenali", 1);
  const booth = await mkUser("V. Anitha", "+910000000005", "booth", "Booth 112", 1);
  const cadre = await mkUser("M. Kumar", "+910000000006", "cadre", "Booth 112", 1);
  const newCadre = await mkUser("R. Devi", "+910000000007", "cadre", "Booth 118", 0);

  // ---- S3 channels ----
  const chState = db.prepare("INSERT INTO channels (name, min_role, created_by) VALUES ('State Command', 'leader', ?)").run(admin).lastInsertRowid;
  const chDist = db.prepare("INSERT INTO channels (name, min_role, created_by) VALUES ('Guntur District', 'mandal', ?)").run(con).lastInsertRowid;
  const chBooth = db.prepare("INSERT INTO channels (name, min_role, created_by) VALUES ('Booth 112 Team', 'cadre', ?)").run(booth).lastInsertRowid;
  const addMember = db.prepare("INSERT OR IGNORE INTO channel_members (channel_id, user_id) VALUES (?, ?)");
  addMember.run(chState, admin); addMember.run(chState, leader); addMember.run(chState, con);
  addMember.run(chDist, con); addMember.run(chDist, man); addMember.run(chDist, booth); addMember.run(chDist, cadre);
  addMember.run(chBooth, booth); addMember.run(chBooth, cadre);
  db.prepare("INSERT INTO messages (channel_id, sender_id, body) VALUES (?, ?, ?)").run(chState, leader, "Welcome to the State Command channel. Coordination messages only — this replaces the WhatsApp group permanently after migration week 2.");
  db.prepare("INSERT INTO messages (channel_id, sender_id, body) VALUES (?, ?, ?)").run(chBooth, booth, "Greeting drive confirmed for Saturday 9 AM. Cadre list attached in tasks.");
  db.prepare("INSERT INTO messages (dm_to, sender_id, body) VALUES (?, ?, ?)").run(cadre, booth, "Kumar garu, please acknowledge the survey assignment before Friday.");

  // broadcast with receipts
  const bc = db.prepare("INSERT INTO messages (sender_id, body, is_broadcast) VALUES (?, ?, 1)").run(leader, "Mahanadu volunteer registrations open now. Every mandal to report headcount by Sunday.");
  const verifiedUsers = db.prepare("SELECT id FROM users WHERE verified = 1 AND id != ?").all(leader);
  const rc = db.prepare("INSERT INTO delivery_receipts (message_id, user_id) VALUES (?, ?)");
  for (const c of verifiedUsers) rc.run(bc.lastInsertRowid, c.id);

  // tasks
  db.prepare("INSERT INTO tasks (title, description, assigned_by, assigned_to, due_date, status) VALUES ('Mahanadu registration drive', 'Register 50 volunteers from Booth 112', ?, ?, date('now', '+7 days'), 'open')").run(booth, cadre);
  db.prepare("INSERT INTO tasks (title, description, assigned_by, assigned_to, due_date, status) VALUES ('Booth 112 voter list update', 'Update the voter list with new additions', ?, ?, date('now', '+3 days'), 'acknowledged')").run(man, booth);

  // ---- S2 surveys (Tally's templates slot in here) ----
  const sv = db.prepare("INSERT INTO surveys (title, description, created_by, status) VALUES (?, ?, ?, 'open')").run("Booth 112 voter sentiment", "Cadre-set survey for the booth-level sentiment baseline", man).lastInsertRowid;
  const qs = [["How many households did you speak to today?", "single", "[\"0-5\",\"6-10\",\"11-20\",\"20+\"]"],
    ["What is the top issue in your area?", "single", "[\"Water\",\"Roads\",\"Jobs\",\"Agriculture\",\"Health\",\"Other\"]"],
    ["Rate your confidence in local cadre coverage (1-5)", "rating", "[]"],
    ["Any follow-up needed on a household?", "text", "[]"]];
  const q = db.prepare("INSERT INTO survey_questions (survey_id, qtext, qtype, options) VALUES (?, ?, ?, ?)");
  for (const [t, ty, o] of qs) q.run(sv, t, ty, o);

  // ---- Tally's 3 seed-ready survey templates (S2 fragment integration) ----
  const sv0 = db.prepare("INSERT INTO surveys (title, description, created_by, status) VALUES (?, ?, ?, 'open')").run("Household Cadre Baseline", "One per household, booth-level master data. Cadre-set.", man).lastInsertRowid;
  q.run(sv0, "Total members in household", "text", "[]");
  q.run(sv0, "How many are registered voters?", "text", "[]");
  q.run(sv0, "Head of household name", "text", "[]");
  q.run(sv0, "Contact mobile number", "text", "[]");
  q.run(sv0, "Household leaning", "single", "[\"Strong TDP\", \"Lean TDP\", \"Undecided\", \"Lean opposition\", \"Strong opposition\"]");
  q.run(sv0, "Who did the household vote for last election?", "single", "[\"TDP\", \"YSRCP\", \"JSP\", \"BJP\", \"Congress\", \"Other\", \"Prefer not to say\"]");
  q.run(sv0, "Welfare schemes household currently receives", "multi", "[\"Amma Vodi\", \"Rythu Bharosa\", \"Aarogyasri\", \"Pension\", \"Housing\", \"None\"]");
  q.run(sv0, "Biggest local issue in one line", "text", "[]");
  q.run(sv0, "Household location", "text", "[]");
  q.run(sv0, "Household / doorstep photo", "text", "[]");
  const sv1 = db.prepare("INSERT INTO surveys (title, description, created_by, status) VALUES (?, ?, ?, 'open')").run("Org Structure & Strength", "Polling of booth/mandal committee structure. Org survey.", man).lastInsertRowid;
  q.run(sv1, "Booth number", "text", "[]");
  q.run(sv1, "Does this booth have an active committee?", "single", "[\"Yes, fully functional\", \"Yes, but incomplete\", \"No\"]");
  q.run(sv1, "Booth committee president (name + membership ID)", "text", "[]");
  q.run(sv1, "Active cadres who did field work this month", "text", "[]");
  q.run(sv1, "Positions currently vacant", "multi", "[\"President\", \"Secretary\", \"Youth wing\", \"Mahila wing\", \"Cell convener\", \"None\"]");
  q.run(sv1, "Committee meetings held in last 90 days", "text", "[]");
  q.run(sv1, "Biggest organizational gap here", "text", "[]");
  const sv2 = db.prepare("INSERT INTO surveys (title, description, created_by, status) VALUES (?, ?, ?, 'open')").run("Booth Issue Pulse (weekly)", "Short recurring pulse to keep contact data fresh and catch sentiment shifts.", man).lastInsertRowid;
  q.run(sv2, "Overall household mood toward TDP this week", "single", "[\"Improving\", \"Same\", \"Worsening\"]");
  q.run(sv2, "Any new grievance raised?", "single", "[\"Yes\", \"No\"]");
  q.run(sv2, "If yes, describe", "text", "[]");
  q.run(sv2, "Opposition activity seen in booth?", "single", "[\"None\", \"Door-to-door\", \"Rally/event\", \"Wall posters/media\", \"Cash/gifts reported\"]");
  q.run(sv2, "Visit location", "text", "[]");
  // sample activity → points
  const pts = db.prepare("INSERT INTO points_ledger (user_id, points, reason, ref_id) VALUES (?, ?, ?, ?)");
  pts.run(cadre, 25, "survey_completed", sv);
  pts.run(cadre, 32, "field_visit", 1);
  pts.run(booth, 25, "survey_completed", sv);
  pts.run(cadre, 40, "field_visit", 2);
  db.prepare("INSERT INTO field_visits (user_id, booth, lat, lng, households_reached, notes, flagged) VALUES (?, 'Booth 112', 16.1667, 80.65, 16, 'Evening door-to-door', 0)").run(cadre);
  db.prepare("INSERT INTO field_visits (user_id, booth, lat, lng, households_reached, notes, flagged) VALUES (?, 'Booth 112', 16.1672, 80.6512, 20, 'Morning round', 0)").run(cadre);

  console.log(`Demo users seeded (login: +910000000001 / TDPdemo123 as admin, +910000000006 / TDPdemo123 as cadre)`);
}

main();
