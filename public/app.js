// app.js — TDP Digital Ecosystem SPA (vanilla, hash-routed).
// Token posture: access token in memory only; refresh held in sessionStorage in this
// web MVP (the mobile build stores it in Keystore/Keychain — see README security notes).
const $app = document.getElementById("app");
const $topbar = document.getElementById("topbar");
let accessToken = null;
let me = null;

const api = async (path, opts = {}) => {
  const res = await fetch("/api/v1" + path, {
    method: opts.method || "GET",
    headers: {
      "Content-Type": "application/json",
      ...(accessToken ? { Authorization: "Bearer " + accessToken } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && sessionStorage.refreshToken) {
    const r = await fetch("/api/v1/auth/refresh", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: sessionStorage.refreshToken }),
    });
    if (r.ok) {
      const j = await r.json();
      accessToken = j.accessToken; sessionStorage.refreshToken = j.refreshToken;
      return api(path, opts);
    }
    logout();
  }
  if (!res.ok) throw new Error(data.error || res.status);
  return data;
};

function esc(s) { return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
const STATUS_PILL = { verified: "ok", flagged: "warn", pending: "mut" };
const PROG_PILL = { announced: "mut", approved: "mut", funded: "warn", launched: "warn", active: "ok", evaluated: "ok" };

function logout() {
  accessToken = null; me = null; sessionStorage.removeItem("refreshToken");
  location.hash = "#/login"; render();
}

// ---------- routes ----------
const routes = {
  "/login": renderLogin,
  "/history": renderHistory,
  "/elections": renderElections,
  "/surveys": renderSurveys,
  "/points": renderPoints,
  "/comms": renderComms,
  "/tasks": renderTasks,
  "/admin": renderAdmin,
};

window.addEventListener("hashchange", render);

async function renderLeaderDash() {
  if (!["leader", "admin"].includes(me.role)) { $app.innerHTML = "<h1>Leader Dashboard</h1><div class='card muted small'>Requires leader role or above.</div>"; return; }
  const { leaderboard, anomalies } = await Promise.all([api("/leaderboard"), api("/leader/anomalies")]);
  const areas = leaderboard.length ? leaderboard : [{ area: me.region || "Unassigned", points: 0, cadres: 0 }];
  const max = Math.max(...areas.map(a => a.points), 1);
  const covered = areas.filter(a => a.points > 0);
  $app.innerHTML = `<h1>Leader Dashboard</h1><p class="sub">Coverage, propaganda gaps, and where to redirect cadre effort.</p>
    <div class="grid">
      <div class="card kpi"><div class="big">${covered.length}</div><div class="muted">areas with activity</div></div>
      <div class="card kpi"><div class="big">${areas.length}</div><div class="muted">areas tracked</div></div>
      <div class="card kpi"><div class="big">${areas.reduce((t, a) => t + a.cadres, 0)}</div><div class="muted">active cadres</div></div>
    </div>
    <div class="card"><h2>Area coverage</h2>${areas.map(a => `
      <div style="margin:6px 0"><div class="row" style="justify-content:space-between"><b>${esc(a.area || "Unassigned")}</b><span class="small muted">${a.points} pts · ${a.cadres} cadre</span></div>
      <div class="bar" style="background:#e5e9f0;border-radius:8px;height:10px"><div style="background:var(--ok);height:10px;border-radius:8px;width:${Math.round(a.points / max * 100)}%"></div></div></div>`).join("")}</div>
    <div class="card"><h2>Propaganda gaps — redirect effort here</h2>${areas.filter(a => !a.points).length ? `<p class="small">No activity recorded in: ${areas.filter(a => !a.points).map(a => `<b>${esc(a.area)}</b>`).join(", ")}.</p>` : '<p class="muted small">No zero-activity areas in the current window.</p>'}</div>
    <div class="card"><h2>Anomaly watch</h2>${anomalies.length ? `<table><tr><th>Flag</th><th>Cadre</th><th>Where</th><th>When</th></tr>${anomalies.map(a => `<tr><td>${a.kind === "impossible_displacement" ? "Impossible displacement" : "Duplicate response"}</td><td>${esc(a.cadre)} <span class="small muted">${esc(a.cadre_region || "")}</span></td><td>${esc(a.ref_label || "")}${a.detail ? `<div class="small muted">${esc(a.detail)}</div>` : ""}</td><td class="small muted">${esc(String(a.created_at || "").slice(0, 16))}</td></tr>`).join("")}</table><p class="muted small">Points on flagged visits are withheld at capture time.</p>` : '<p class="muted small">No flags in your region. Impossible-displacement and duplicate-response flags surface here as they happen; points on flagged visits are withheld at capture time.</p>'}</div>`;
}
routes["/leader"] = renderLeaderDash;

async function render() {
  const path = location.hash.replace(/^#/, "") || "/history";
  document.querySelectorAll("[data-nav]").forEach(a => a.classList.toggle("active", a.getAttribute("href") === "#" + path));
  if (!me) { accessToken = null; return routes["/login"](); }
  $topbar.classList.remove("hidden");
  document.getElementById("who").innerHTML = `<b>${esc(me.name)}</b><br><span class="small">${esc(me.membership_id)} · ${esc(me.role)}${me.verified ? " · verified" : ""}</span>`;
  document.getElementById("nav-admin").classList.toggle("hidden", !["leader", "admin"].includes(me.role));
  document.getElementById("nav-leader").classList.toggle("hidden", !["leader", "admin"].includes(me.role));
  const fn = routes[path] || routes["/history"];
  await fn();
}

// ---------- login ----------
function renderLogin() {
  $topbar.classList.add("hidden");
  $app.innerHTML = `
  <div class="authbox card">
    <h1 style="color:var(--gold)">TDP Digital Ecosystem</h1>
    <p class="sub">One identity · three segments · secure by design</p>
    <label>Phone</label><input id="phone" placeholder="+91xxxxxxxxxx">
    <label>Password</label><input id="pw" type="password" placeholder="password">
    <div class="row" style="margin-top:14px">
      <button id="loginBtn">Sign in</button>
      <button id="regBtn" class="ghost">Create account</button>
    </div>
    <div class="err" id="err"></div>
    <p class="small muted" style="margin-top:10px">Creating an account issues your membership ID (MID) at install. Comms portal access unlocks after cadre verification by an admin.</p>
  </div>`;
  const fail = e => document.getElementById("err").textContent = e.message || e;
  document.getElementById("loginBtn").onclick = async () => {
    try {
      const j = await api("/auth/login", { method: "POST", body: { phone: phone.value, password: pw.value } });
      accessToken = j.accessToken; sessionStorage.refreshToken = j.refreshToken; me = j.user;
      me.verified = true; render();
    } catch (e) { fail(e); }
  };
  document.getElementById("regBtn").onclick = async () => {
    try {
      const j = await api("/auth/register", { method: "POST", body: { name: prompt("Full name") || "", phone: phone.value, password: pw.value } });
      accessToken = j.accessToken; sessionStorage.refreshToken = j.refreshToken; me = j.user;
      me.verified = false; // new accounts: comms unlocks after admin verification
      render();
    } catch (e) { fail(e); }
  };
}

// ---------- S1: history ----------
async function renderHistory() {
  $app.innerHTML = `<h1>Public History</h1><p class="sub">Source-led record, 1982 to present. Every event carries its sources; conflicts are flagged, never overwritten.</p><div id="tl" class="tl"><p class="muted">Loading…</p></div>`;
  const { events } = await api("/about/timeline");
  const cats = [...new Set(events.map(e => e.category))];
  const tl = document.getElementById("tl");
  const draw = list => tl.innerHTML = list.length ? list.map(e => `
    <div class="ev">
      <div class="date">${esc(e.event_date)}${e.end_date ? " → " + esc(e.end_date) : ""}</div>
      <b>${esc(e.title)}</b> <span class="pill ${STATUS_PILL[e.verification_status]}">${esc(e.verification_status)}</span>
      <div class="small muted">${esc(e.summary)}</div>
      ${e.source_ids.length ? `<div class="srcnote">Sources: ${e.source_ids.map(id => `<a href="#/source-${id}">[${id}]</a>`).join(" ")}</div>` : ""}
    </div>`).join("") : `<p class="muted">No events in this filter.</p>`;
  draw(events);
  // Programme status cards (S1 fragment)
  try {
    const { programmes } = await api("/about/programmes");
    if (programmes.length) {
      const pc = document.createElement("div");
      pc.className = "card"; pc.style.marginBottom = "14px";
      pc.innerHTML = `<h2>Programme status cards</h2><div class="grid">${programmes.map(p => `
        <div class="card" style="margin:6px 0"><b>${esc(p.name || p.title || "Programme")}</b>
        <div class="small muted">${esc(p.announced_date || "")} · <span class="pill ${p.status === "active" ? "ok" : "mut"}">${esc(p.status || "recorded")}</span></div>
        <div class="small" style="margin-top:4px">${esc(p.summary || p.description || "")}</div></div>`).join("")}</div>`;
      $app.insertBefore(pc, tl);
    }
  } catch { /* programmes optional */ }
  const bar = document.createElement("div");
  bar.className = "row"; bar.style.marginBottom = "14px";
  bar.innerHTML = `<select id="cat" style="max-width:220px"><option value="">All topics</option>${cats.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join("")}</select>`;
  $app.insertBefore(bar, tl);
  document.getElementById("cat").onchange = ev2 => {
    const v = ev2.target.value;
    draw(v ? events.filter(e => e.category === v) : events);
  };
}

async function renderElections() {
  $app.innerHTML = `<h1>Election Explorer</h1><p class="sub">Assembly and Lok Sabha results. Undivided Andhra Pradesh and post-bifurcation Andhra Pradesh are kept strictly separate.</p><div id="el"><p class="muted">Loading…</p></div>`;
  const { results } = await api("/about/elections");
  const el = document.getElementById("el");
  const draw = j => {
    const rows = results.filter(r => j === "all" || r.jurisdiction === j);
    el.innerHTML = `<table><tr><th>Year</th><th>Type</th><th>Jurisdiction</th><th>Total seats</th><th>Seats won</th><th>Vote share</th><th>Note</th></tr>
      ${rows.map(r => `<tr><td>${r.election_year}</td><td>${esc(r.election_type)}</td><td>${esc(r.jurisdiction)}</td><td>${r.total_seats ?? "—"}</td><td>${r.seats_won ?? '<span class="pill warn">unverified</span>'}</td><td>${r.vote_share != null ? r.vote_share + "%" : "—"}</td><td class="small muted">${esc(r.bifurcation_note || "")}</td></tr>`).join("")}</table>`;
  };
  draw("all");
  const bar = document.createElement("div");
  bar.className = "row"; bar.style.marginBottom = "14px";
  bar.innerHTML = `<select id="jur" style="max-width:280px">
    <option value="all">All results</option>
    <option value="undivided_ap">Undivided Andhra Pradesh (pre-2014)</option>
    <option value="andhra_pradesh">Andhra Pradesh (post-bifurcation)</option>
    <option value="loksabha">Lok Sabha</option></select>`;
  $app.insertBefore(bar, el);
  document.getElementById("jur").onchange = e => draw(e.target.value);
}

// ---------- S2: surveys ----------
async function renderSurveys() {
  const { surveys, answered } = await api("/surveys");
  $app.innerHTML = `<h1>Cadre Surveys</h1><p class="sub">Open surveys assigned to you. Completing a survey earns points.</p><div id="sv" class="grid"></div>
    <div class="card hidden" id="takeCard"></div>`;
  const sv = document.getElementById("sv");
  sv.innerHTML = surveys.map(s => `
    <div class="card"><b>${esc(s.title)}</b>
      <div class="small muted">${esc(s.description || "")}</div>
      <div class="badge-row"><span class="pill ${s.status === "open" ? "ok" : "mut"}">${esc(s.status)}</span>
      ${answered.includes(s.id) ? '<span class="pill ok">completed ✓</span>' : ""}</div>
      <button data-open="${s.id}" style="margin-top:10px">Open</button></div>`).join("");
  sv.querySelectorAll("[data-open]").forEach(b => b.onclick = () => openSurvey(b.dataset.open));
}

async function openSurvey(id) {
  const { survey, questions } = await api("/surveys/" + id);
  const card = document.getElementById("takeCard");
  card.classList.remove("hidden");
  card.innerHTML = `<h2>${esc(survey.title)}</h2>` + questions.map(q => `
    <label>${esc(q.qtext)}</label>
    ${q.qtype === "text" ? `<textarea data-q="${q.id}"></textarea>` :
      (q.qtype === "rating" ? `<select data-q="${q.id}">${[1,2,3,4,5].map(n => `<option>${n}</option>`).join("")}</select>` :
        `<div>${(q.options || []).map(o => `<label style="display:inline-flex;align-items:center;gap:6px;margin-right:14px"><input type="${q.qtype === "multi" ? "checkbox" : "radio"}" name="q${q.id}" data-q="${q.id}" value="${esc(o)}"> ${esc(o)}</label>`).join("")}</div>`)}
  `).join("") + `<div class="row" style="margin-top:14px"><button id="submitS">Submit (+25 points)</button><span class="err" id="sErr"></span></div>`;
  document.getElementById("submitS").onclick = () => {
    const answers = {};
    card.querySelectorAll("[data-q]").forEach(el => {
      if (el.type === "checkbox") { if (el.checked) (answers[el.dataset.q] = answers[el.dataset.q] || []).push(el.value); }
      else if (el.type === "radio") { if (el.checked) answers[el.dataset.q] = el.value; }
      else if (el.value) answers[el.dataset.q] = el.value;
    });
    navigator.geolocation?.getCurrentPosition(pos => send(pos.coords.latitude, pos.coords.longitude), () => send(null, null), { timeout: 5000 });
    const send = async (lat, lng) => {
      try {
        const j = await api(`/surveys/${id}/respond`, { method: "POST", body: { answers, lat, lng } });
        card.innerHTML = `<span class="pill ok">Response recorded · +${j.pointsAwarded} points</span>`;
        renderSurveys();
      } catch (e) { document.getElementById("sErr").textContent = e.message; }
    };
  };
}

// ---------- S2: points & leaderboard ----------
async function renderPoints() {
  const [mine, board] = await Promise.all([api("/points/me"), api("/leaderboard")]);
  const visits = mine.ledger.filter(l => l.reason === "field_visit").length;
  $app.innerHTML = `
    <h1>Points & Field Progress</h1><p class="sub">Rewards tied to real field activity. Daily earn cap 200; every visit is geotagged and checked.</p>
    <div class="grid">
      <div class="card kpi"><div class="big">${mine.points}</div><div class="muted">your points</div></div>
      <div class="card kpi"><div class="big">${visits}</div><div class="muted">field visits logged</div></div>
      <div class="card kpi"><div class="big">${board.leaderboard[0]?.points ?? 0}</div><div class="muted">leader of ${board.scope || "region"}</div></div>
    </div>
    <div class="row" style="margin:14px 0">
      <select id="scope" style="max-width:220px">
        <option value="booth">By booth</option><option value="mandal">By mandal</option><option value="constituency">By constituency</option>
      </select>
      <button id="logVisit" class="ghost">Log field visit</button>
    </div>
    <div class="card"><h2>Leaderboard</h2><div id="lb"></div></div>
    <div class="card"><h2>Your recent activity</h2><table id="ledger"></table></div>`;
  const lb = document.getElementById("lb"), ledger = document.getElementById("ledger");
  const drawBoard = scope => api("/leaderboard?scope=" + scope).then(({ leaderboard }) =>
    lb.innerHTML = `<table><tr><th>Area</th><th>Points</th><th>Cadres</th></tr>${leaderboard.map(r => `<tr><td>${esc(r.area || "Unassigned")}</td><td>${r.points}</td><td>${r.cadres}</td></tr>`).join("")}</table>`);
  drawBoard(board.scope);
  document.getElementById("scope").onchange = e => drawBoard(e.target.value);
  const LEDGER_CLS = { field_visit: "ok", visit_held: "warn", visit_rejected: "bad" };
  ledger.innerHTML = `<tr><th>Points</th><th>Reason</th><th>When</th></tr>${mine.ledger.map(l => {
    const neg = l.reason.includes("reject") ? "bad" : l.reason.includes("hold") || l.reason.includes("pending") ? "warn" : l.points > 0 ? "ok" : "bad";
    return `<tr><td style="color:var(--${neg})">${l.points > 0 ? "+" : ""}${l.points}${l.reason.includes("hold") || l.reason.includes("pending") ? " (pending)" : ""}</td><td>${esc(l.reason)}</td><td class="small muted">${esc(l.created_at)}</td></tr>`;
  }).join("")}`;
  document.getElementById("logVisit").onclick = () => {
    navigator.geolocation?.getCurrentPosition(async pos => {
      try {
        const { lat, lng } = pos.coords;
        const hh = parseInt(prompt("Households reached this visit:") || "0", 10);
        const j = await api("/visits", { method: "POST", body: { booth: me.region || "Unassigned", lat, lng, households: hh, notes: "logged from app" } });
        alert(j.flagged ? "Visit logged but FLAGGED for verification review — points withheld." : `Visit logged · +${j.pointsAwarded} points`);
        renderPoints();
      } catch (e) { alert(e.message); }
    }, err => alert("Location is required to log a visit: " + err.message));
  };
}

// ---------- S3: comms ----------
async function renderComms() {
  if (!me.verified) {
    $app.innerHTML = `<h1>Comms Portal</h1><div class="card"><b>Verification required.</b>
      <p class="muted small" style="margin-top:6px">Your MID ${esc(me.membership_id)} is issued. The comms portal opens once an admin verifies your cadre status — this is the tokenized-access gate that replaced the old open WhatsApp model.</p></div>`;
    return;
  }
  $app.innerHTML = `<h1>Comms Portal</h1><p class="sub">Encrypted-at-rest posture, role-gated channels, broadcast with delivery receipts.</p>
    <div class="row" style="margin-bottom:12px">
      <button id="tabCh">Channels</button><button id="tabDm" class="ghost">DMs</button><button id="tabBc" class="ghost">Broadcasts</button>
    </div><div id="pane"></div>`;
  const pane = document.getElementById("pane");
  const setTab = (btn, fn) => {
    document.querySelectorAll(".topbar ~ main .row button").forEach(b => b.classList.remove("ghost"));
    btn.classList.add("ghost");
    fn();
  };
  document.getElementById("tabCh").onclick = e => setTab(e.target, showChannels);
  document.getElementById("tabDm").onclick = e => setTab(e.target, showDm);
  document.getElementById("tabBc").onclick = e => setTab(e.target, showBc);
  showChannels();

  async function showChannels() {
    const { channels } = await api("/channels");
    pane.innerHTML = `<div class="grid">${channels.map(c => `<div class="card"><b># ${esc(c.name)}</b><div class="small muted">min role: ${esc(c.min_role)}</div><button data-c="${c.id}" style="margin-top:8px">Open</button></div>`).join("")}</div><div class="card hidden" id="chatCard"></div>`;
    pane.querySelectorAll("[data-c]").forEach(b => b.onclick = () => openChannel(b.dataset.c));
  }
  async function openChannel(id) {
    const card = document.getElementById("chatCard");
    card.classList.remove("hidden");
    const draw = async () => {
      const { messages } = await api(`/channels/${id}/messages`);
      card.innerHTML = `<h2>Channel</h2><div class="chat" id="chat">${messages.map(m => `
        <div class="msg ${m.sender_id === me.id ? "mine" : ""}"><div class="from">${esc(m.sender_name)}</div>${esc(m.body)}</div>`).join("")}</div>
        <div class="row" style="margin-top:10px"><input id="msgBox" placeholder="Message…"><button id="sendBtn">Send</button></div>`;
      card.querySelector(".chat").scrollTop = 9e9;
      document.getElementById("sendBtn").onclick = async () => {
        await api(`/channels/${id}/messages`, { method: "POST", body: { body: document.getElementById("msgBox").value } });
        draw();
      };
    };
    draw();
  }
  async function showDm() {
    const { messages } = await api("/dm/inbox");
    pane.innerHTML = `<div class="card"><h2>Direct messages</h2>${messages.length ? messages.map(m => `<div class="msg" style="margin:8px 0"><div class="from">${esc(m.sender_name)}</div>${esc(m.body)}</div>`).join("") : '<p class="muted small">No DMs yet.</p>'}</div>
      <div class="card"><h2>New DM</h2><label>User ID</label><input id="dmTo"><label>Message</label><input id="dmBody"><button id="dmSend" style="margin-top:10px">Send</button><span class="err" id="dmErr"></span></div>`;
    document.getElementById("dmSend").onclick = async () => {
      try { await api(`/dm/${document.getElementById("dmTo").value}`, { method: "POST", body: { body: document.getElementById("dmBody").value } });
        document.getElementById("dmErr").textContent = ""; showDm();
      } catch (e) { document.getElementById("dmErr").textContent = e.message; }
    };
  }
  async function showBc() {
    const { broadcasts } = await api("/broadcasts");
    pane.innerHTML = `<div class="card"><h2>Broadcasts</h2>${broadcasts.map(m => `
      <div class="card" style="margin:8px 0"><div class="small muted">from ${esc(m.sender_name)} · ${esc(m.created_at)} · ${m.read_at ? '<span class="pill ok">read</span>' : '<span class="pill mut">delivered</span>'}</div>${esc(m.body)}
      ${!m.read_at ? `<button data-read="${m.id}" class="ghost" style="margin-top:6px">Mark read</button>` : ""}</div>`).join("")}</div>
      ${["constituency", "leader", "admin"].includes(me.role) ? `<div class="card"><h2>New broadcast (leaders only)</h2><textarea id="bcBody" rows="3"></textarea><button id="bcSend" style="margin-top:10px">Broadcast to all verified cadre</button><span class="err" id="bcErr"></span></div>` : ""}`;
    pane.querySelectorAll("[data-read]").forEach(b => b.onclick = async () => { await api(`/receipts/${b.dataset.read}/read`, { method: "POST" }); showBc(); });
    const bcSend = document.getElementById("bcSend");
    if (bcSend) bcSend.onclick = async () => {
      try { const j = await api("/broadcast", { method: "POST", body: { body: document.getElementById("bcBody").value } });
        document.getElementById("bcErr").textContent = ""; alert(`Broadcast delivered to ${j.deliveredTo} cadre`); showBc();
      } catch (e) { document.getElementById("bcErr").textContent = e.message; }
    };
  }
}

// ---------- S3: tasks ----------
async function renderTasks() {
  if (!me.verified) { $app.innerHTML = "<h1>Tasks</h1><div class='card muted small'>Available after cadre verification.</div>"; return; }
  const { tasks } = await api("/tasks");
  $app.innerHTML = `<h1>Task Dispatch</h1><p class="sub">Assigned work with acknowledgement and completion tracking.</p>
    <div class="card">${tasks.length ? `<table><tr><th>Task</th><th>From</th><th>Due</th><th>Status</th><th></th></tr>
    ${tasks.map(t => `<tr><td><b>${esc(t.title)}</b><div class="small muted">${esc(t.description || "")}</div></td><td>${esc(t.assigned_by_name)}</td><td>${esc(t.due_date || "—")}</td>
      <td><span class="pill ${t.status === "done" ? "ok" : t.status === "acknowledged" ? "warn" : "mut"}">${esc(t.status)}</span></td>
      <td>${t.status !== "done" ? `<button data-t="${t.id}" data-s="${t.status === "open" ? "acknowledged" : "done"}">${t.status === "open" ? "Acknowledge" : "Mark done"}</button>` : ""}</td></tr>`).join("")}</table>` : '<p class="muted">No tasks yet.</p>'}</div>
    ${me.role !== "cadre" ? `<div class="card"><h2>Dispatch a task</h2><label>Title</label><input id="tTitle"><label>Assign to (user id)</label><input id="tTo"><label>Due date</label><input id="tDue" placeholder="YYYY-MM-DD"><button id="tSend" style="margin-top:10px">Assign</button><span class="err" id="tErr"></span></div>` : ""}`;
  document.querySelectorAll("[data-t]").forEach(b => b.onclick = async () => {
    await api(`/tasks/${b.dataset.t}`, { method: "PATCH", body: { status: b.dataset.s } });
    renderTasks();
  });
  const tSend = document.getElementById("tSend");
  if (tSend) tSend.onclick = async () => {
    try { await api("/tasks", { method: "POST", body: { title: document.getElementById("tTitle").value, assignedTo: +document.getElementById("tTo").value, dueDate: document.getElementById("tDue").value } });
      renderTasks();
    } catch (e) { document.getElementById("tErr").textContent = e.message; }
  };
}

// ---------- admin ----------
async function renderAdmin() {
  if (!["leader", "admin"].includes(me.role)) { $app.innerHTML = "<h1>Admin</h1><div class='card muted small'>Requires leader role or above.</div>"; return; }
  const { users } = await api("/admin/users");
  $app.innerHTML = `<h1>Admin Console</h1><p class="sub">Cadre verification unlocks comms access. Role changes propagate on next token refresh.</p>
    <div class="card"><table><tr><th>Name</th><th>MID</th><th>Role</th><th>Region</th><th>Verified</th><th>Actions</th></tr>
    ${users.map(u => `<tr><td>${esc(u.name)}</td><td class="small">${esc(u.membership_id)}</td><td>${esc(u.role)}</td><td>${esc(u.region || "—")}</td>
      <td>${u.verified ? '<span class="pill ok">verified</span>' : '<span class="pill warn">pending</span>'}</td>
      <td class="row small">
        ${!u.verified ? `<button data-v="${u.id}" class="ghost">Verify</button>` : ""}
        <button data-role="${u.id}" class="ghost">Role…</button>
      </td></tr>`).join("")}</table></div>`;
  document.querySelectorAll("[data-v]").forEach(b => b.onclick = async () => {
    await api(`/admin/users/${b.dataset.v}`, { method: "PATCH", body: { verified: true } });
    renderAdmin();
  });
  document.querySelectorAll("[data-role]").forEach(b => b.onclick = async () => {
    const role = prompt("Role: cadre | booth | mandal | constituency | leader | admin");
    if (role) { await api(`/admin/users/${b.dataset.role}`, { method: "PATCH", body: { role } }); renderAdmin(); }
  });
}

// bootstrap: silent refresh on load
(async function boot() {
  if (sessionStorage.refreshToken) {
    try {
      const r = await fetch("/api/v1/auth/refresh", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refreshToken: sessionStorage.refreshToken }) });
      if (r.ok) {
        const j = await r.json();
        accessToken = j.accessToken; sessionStorage.refreshToken = j.refreshToken; me = j.user;
      }
    } catch {}
  }
  render();
})();
