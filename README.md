# TDP Digital Ecosystem

Native-quality app platform for the Telugu Desam Party: three blended segments on one identity spine.

- **S1 — Public History / About Us**: 1982→present for the next generation. 20-scene film, interactive timeline, election explorer, source cards / claim register, archive. (PRD: `docs/TDP_About_Us_Product_Requirements_Document.docx`)
- **S2 — Cadre Survey & Reward Engine**: cadre-set and general surveys, activity tracking (D2D), reward points visualizing each cadre's area progress to amplify propaganda reach.
- **S3 — Internal Comms Portal**: replaces WhatsApp + basic automation. User creation at install, tokenized auth IDs for verified cadre, role-based access, encrypted chat/channels, broadcast + task dispatch.

Security baseline is inherited from the MyTDP v7.2.0 audit (`docs/MyTDP_Security_Audit.md`): TLS-only, no cleartext, no hardcoded keys, Keystore/Keychain-backed tokens, certificate pinning on mobile.

## Layout

```
apps/mobile     Expo / React Native app (cadre + admin)
apps/web        Next.js web (public history experience + dashboards)
services/       Fastify (Node 22, TypeScript) microservices
  identity      membership-ID spine, tokenized auth IDs, roles (all segments)
  survey        surveys, activities, points ledger, area analytics
  comms         channels, messages, broadcasts, task dispatch
  gateway       API gateway / auth edge
packages/       shared TS types, clients, UI kit
infra/          docker-compose, migrations, deploy
docs/           PRD, audit, history, ADRs
```

## Quick start

```bash
docker compose -f infra/docker-compose.yml up -d   # postgres
pnpm i && pnpm -r build && pnpm dev                # all services + web
```

Status: scaffold phase. See `docs/ROADMAP.md`.
