# S3 — Internal Comms Portal: Data Model, Auth Spec, UI Screens
SASTRAVA / TDP Digital Ecosystem. Shared membership-ID spine. Security baseline per MyTDP audit.

## 1. Data model (JSON schema)

```json
{
  "users": {
    "id": "uuid",
    "cadre_token_id": "string (opaque tokenized ID, never the raw membership ID)",
    "membership_id_ref": "string (server-side only, spine reference)",
    "display_name": "string",
    "phone_verified": "boolean",
    "role": "cadre | booth | mandal | constituency | leader",
    "org_node_id": "uuid (booth/mandal/constituency node they belong to)",
    "status": "active | suspended | revoked",
    "created_at": "iso8601",
    "last_active_at": "iso8601"
  },
  "org_nodes": {
    "id": "uuid",
    "type": "booth | mandal | constituency",
    "parent_id": "uuid | null",
    "name": "string",
    "leader_user_id": "uuid"
  },
  "channels": {
    "id": "uuid",
    "type": "group | broadcast | dm",
    "scope_node_id": "uuid (org node it belongs to)",
    "min_role": "cadre | booth | mandal | constituency | leader",
    "name": "string | null (null for DM)",
    "member_user_ids": ["uuid"],
    "encryption": "e2e (dm/group) | server_e2e_rest (broadcast)",
    "created_by": "uuid",
    "created_at": "iso8601"
  },
  "messages": {
    "id": "uuid",
    "channel_id": "uuid",
    "sender_user_id": "uuid",
    "body_ciphertext": "string (ciphertext at rest for e2e channels; plaintext body never logged)",
    "sent_at": "iso8601",
    "edited_at": "iso8601 | null",
    "attachments": [{"id":"uuid","mime":"string","url":"string"}]
  },
  "tasks": {
    "id": "uuid",
    "channel_id": "uuid | null",
    "title": "string",
    "description": "string",
    "assigned_by": "uuid (must hold role >= assignee's role)",
    "assigned_to_user_ids": ["uuid"],
    "due_at": "iso8601",
    "status_per_user": [{"user_id":"uuid","state":"assigned|acknowledged|in_progress|done","updated_at":"iso8601"}],
    "created_at": "iso8601"
  },
  "delivery_receipts": {
    "message_id": "uuid",
    "user_id": "uuid",
    "delivered_at": "iso8601 | null",
    "read_at": "iso8601 | null",
    "device_id": "string"
  }
}
```

Access rules: receipts readable only by sender and roles >= scope of the channel. Org node hierarchy enforces downward visibility (leader sees all below; cadre sees own booth only).

## 2. Auth/identity spec (shared membership-ID spine)

**Install-time creation flow**
1. User installs app → enters membership ID + registered phone.
2. Spine API verifies membership ID exists and phone matches; OTP to registered phone is a liveness check only (identity comes from the spine).
3. Server provisions user record, issues **tokenized cadre ID** (signed opaque token bound to membership ID + device + role). Raw membership ID never stored on device after provisioning.
4. Role assigned by verifying leader via admin console or spine record.

**Tokens**
- Access token: JWT, 15-min TTL.
- Refresh token: rotating, stored in Android Keystore (StrongBox/hardware-backed where available), device-bound, server-side revocable per role change or suspension.
- Role change or suspension invalidates refresh on next cycle; demoted cadre loses access within one refresh, not on session expiry.

**Role checks**
- RBAC, five levels with downward inheritance.
- Server-side check on every API call: user role >= channel/task min_role, and user's org node within scope.
- Client role data is display-only; never authoritative.

**Security baseline (MyTDP findings → mitigation in this build)**
| Finding | This build |
|---|---|
| High: global cleartext traffic | `usesCleartextTraffic=false`, network security config allowlist, HTTPS-only |
| High: payment init over plain HTTP | TLS-only payment flows, TLS 1.2+, cert pinning on payment endpoints |
| High: hardcoded Google Speech API key | Server-side proxy endpoint; app carries zero API keys |
| Medium: no cert pinning | Pin leaf + backup certs (mandatory backup avoids bricking on rotation) |
| Medium: plaintext token storage | Keystore-backed storage, device-bound tokens |
| DPDP | Tokenized IDs not raw membership, consent at provisioning, audit logging, message retention policy |

## 3. UI screens (comms)
1. Onboarding: membership ID entry → OTP verify → provisioning status
2. Home/Channels list (scoped by role)
3. Group channel view (encrypted chat)
4. DM view
5. Broadcast compose (leader roles only) + broadcast list
6. Task dispatch: create/assign (leader) + my tasks list (all)
7. Task detail: status, acknowledgements, per-user progress
8. Receipts view (sender/leader): delivered/read per message
9. Admin: user provisioning approval, role assignment, suspend/revoke
10. Settings: security info, session/device list, logout
