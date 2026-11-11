import Fastify from 'fastify'
import cors from '@fastify/cors'
// S3: E2E-encrypted channels, broadcast, task dispatch, delivery analytics. Replaces WhatsApp+automation.
const app = Fastify({ logger: true })
await app.register(cors, { origin: true })
app.get('/health', async () => ({ ok: true, service: 'comms' }))
app.listen({ port: 8083, host: '0.0.0.0' })
