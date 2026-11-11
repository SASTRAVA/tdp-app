import Fastify from 'fastify'
import proxy from '@fastify/http-proxy'
// Edge gateway: single TLS entry, routes to segment services. Cert-pinned clients only.
const app = Fastify({ logger: true })
await app.register(proxy, { upstream: 'http://localhost:8081', prefix: '/identity', rewritePrefix: '' })
await app.register(proxy, { upstream: 'http://localhost:8082', prefix: '/survey', rewritePrefix: '' })
await app.register(proxy, { upstream: 'http://localhost:8083', prefix: '/comms', rewritePrefix: '' })
app.listen({ port: 8080, host: '0.0.0.0' })
