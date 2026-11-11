import Fastify from 'fastify'
import cors from '@fastify/cors'
import crypto from 'node:crypto'
// Identity spine (ADR-001): membership-ID registry -> tokenized auth IDs -> segment-scoped claims.
// Security baseline: no secrets in code; JWT_SECRET injected via env (never commit).
const app = Fastify({ logger: true })
await app.register(cors, { origin: true })

type Member = { memberId: string; name: string; roles: string[]; verified: boolean }
const members = new Map<string, Member>()

app.get('/health', async () => ({ ok: true, service: 'identity' }))

// Admin issues a tokenized auth ID to a verified cadre member (S3 install flow entry point).
app.post<{ body: { memberId: string; name: string; roles?: string[] } }>('/members', async (req, rep) => {
  const { memberId, name, roles = ['cadre'] } = req.body
  if (!memberId || !name) return rep.code(400).send({ error: 'memberId and name required' })
  const authId = crypto.randomBytes(16).toString('base64url') // tokenized auth id, stored hashed in prod
  members.set(memberId, { memberId, name, roles, verified: true })
  return { memberId, authId, roles }
})

app.post<{ body: { memberId: string; authId: string } }>('/auth/login', async (req, rep) => {
  const m = members.get(req.body.memberId)
  if (!m || !m.verified) return rep.code(401).send({ error: 'unverified member' })
  // TODO(phase-2): verify authId hash, Keystore-backed refresh on mobile, cert-pinned transport
  const token = crypto.randomBytes(24).toString('base64url')
  return { token, roles: m.roles }
})

app.listen({ port: 8081, host: '0.0.0.0' })
