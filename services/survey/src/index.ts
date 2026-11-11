import Fastify from 'fastify'
import cors from '@fastify/cors'
// S2: survey builder, D2D activity capture, immutable points ledger, area analytics.
const app = Fastify({ logger: true })
await app.register(cors, { origin: true })
app.get('/health', async () => ({ ok: true, service: 'survey' }))
const points = new Map<string, number>() // memberId -> points (move to Postgres ledger in M4)
app.post<{ body: { memberId: string; activity: string; points: number } }>('/activities', async (req) => {
  const p = points.get(req.body.memberId) ?? 0
  points.set(req.body.memberId, p + (req.body.points || 0))
  return { memberId: req.body.memberId, total: points.get(req.body.memberId) }
})
app.get<{ querystring: { memberId: string } }>('/points', async (req) => ({ memberId: req.query.memberId, total: points.get(req.query.memberId) ?? 0 }))
app.listen({ port: 8082, host: '0.0.0.0' })
