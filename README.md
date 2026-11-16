# TDP Digital Ecosystem — MVP Build

One app, three segments, one identity spine. Built for SASTRAVA's TDP proposal review.

## What this is

A working, seeded, tested MVP of the full ecosystem proposed in
`TDP_App_Quote_SASTRAVA_v1.md` (Professional package: all three segments):

- **S1 Public History ("About Us")** — source-led timeline (36 events, 1982→2024),
  election explorer with undivided-AP vs post-bifurcation-AP kept strictly separate
  (11 election records incl. the 1984 Lok Sabha sweep), programme status cards
  (10 programmes), and a source register. Conflicts are *flagged, never overwritten*;
  unverified figures render as "unverified" rather than a made-up number.
- **S2 Cadre Survey & Reward Engine** — surveys with geotagged responses, field-visit
  logging with anti-gaming (impossible-displacement flagging, per-visit cap,
  daily earn cap 200, duplicate-response protection), points ledger, and
  leaderboard by area.
- **S3 Secure Comms Portal** — install-time user creation issuing a membership ID
  (MID), admin verification gate for comms access, role hierarchy
  (cadre → booth → mandal → constituency → leader → admin), role-gated channels,
  DMs, leader-only broadcast with delivery/read receipts, and task dispatch with
  acknowledgement.
- **Admin console** — cadre verification (unlocks comms), role management.

## Run it

```bash
npm install
npm run seed      # seeds S1 history data + demo users + channels + a survey
npm start         # serves on :3001 (or PORT=...)
npm test          # 31 end-to-end checks (BASE=http://localhost:3101 PORT=3101)
```

Demo logins (password `TDPdemo123`): admin `+910000000001`, leader `+910000000002`,
mandal `+910000000004`, booth `+910000000005`, verified cadre `+910000000006`.

## Security posture (answers every finding in MyTDP_Security_Audit.md)

| MyTDP finding (production app audit) | This build |
|---|---|
| F-01 global cleartext traffic | HTTPS-only + HSTS in production via helmet CSP/HSTS; dev CSP on |
| F-02 payment init over plain HTTP | no payment surface in MVP; when added, TLS-only + pinned endpoints |
| F-03 hardcoded Google Speech API key | zero client-side secrets; JWT secret env-only, refuses production boot without it |
| F-05 no certificate pinning | pinning belongs in the mobile wrapper (documented); web MVP serves HTTPS-only |
| F-06 plaintext token storage | access token in memory only (web) / Keystore (mobile); refresh hashed (SHA-256) in DB, rotated on use, revocable |
| F-08 dev host in prod | single explicit config; no dev endpoints compiled in |
| F-10 DPDP / data minimisation | role-scoped reads, no third-party ad/analytics SDKs, receipts visible only to senders + role floor |
| OTP/authorization abuse | rate limits on register/login/refresh (10-30 per 15 min), role-floor middleware on every privileged route, membership checks server-side |

Anti-gaming (S2): GPS required for visits, visits >500 km from the user's previous
point are flagged with points withheld, households-per-visit capped at 40 points,
duplicate survey responses rejected (unique constraint), daily earn cap 200.

## What is deliberately NOT in the MVP

- Payments/donations (needs the client's gateway decision)
- Matrix/WebRTC encrypted chat transport (S3 spec: Cipher's comms spec — the MVP
  implements channels/DM/broadcast/tasks/receipts on the spine; E2EE transport is
  the next increment)
- 20-scene film delivery (assets exist separately; the app has the data layer
  for scene/chapter metadata)
- Telugu localization strings (structure ready; content pass pending)

## Structure

```
server/  index.js (API + static), db.js (SQLite schema), auth.js (identity spine),
         seed.js, test.js (31 e2e checks)
public/  index.html + app.js (vanilla SPA, hash-routed, dark-navy/gold identity)
data/    history.json — S1 dataset extracted from the verified compilation
         (36 events, 11 elections, 10 programmes, 10 sources; unverified figures
         are null and flagged, never invented)
```
