# Checkbox-v3

A real-time collaborative checkbox app where 1000 checkboxes are shared across all connected users. Authentication is delegated to an external **ChaiAurAuth** OIDC provider. Built with WebSockets, Redis pub/sub, and a single Express server.

---

## Project Overview

Any user who visits the app must authenticate first via ChaiAurAuth. Once signed in, they can check or uncheck any of the 1000 checkboxes. Every change is broadcast in real time to all connected users via WebSockets. Hovering over a checked checkbox shows the first name of the last person who checked it.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Runtime | Node.js (ESM) |
| HTTP framework | Express v5 |
| WebSockets | Socket.IO v4 |
| Authentication | External OIDC provider (ChaiAurAuth) — RS256 JWT, httpOnly cookie |
| JWT verification | `jsonwebtoken` + `jwks-rsa` (fetches public key from JWKS endpoint) |
| Cache / Pub-Sub | Redis (Valkey via Docker) |
| Redis client | ioredis |
| Package manager | pnpm |

---

## Features

- **External OIDC authentication** — delegates sign-in/sign-up to ChaiAurAuth via the Authorization Code flow
- **RS256 JWT verification** — tokens verified against the public key fetched live from ChaiAurAuth's JWKS endpoint
- **httpOnly cookie session** — `id_token` stored as a cookie, never accessible to JavaScript (XSS protection)
- **Protected routes** — unauthenticated requests are redirected to `/auth/login`
- **Real-time checkbox sync** — Socket.IO broadcasts every change to all connected clients instantly
- **Redis pub/sub** — decouples state updates from broadcasts, making the app horizontally scalable
- **Checkbox state persistence** — full state stored in Redis as `{ checked, firstName }[]`, survives server restarts
- **Checker attribution** — hovering over a checked checkbox shows the first name of the last user who checked it
- **Per-socket rate limiting** — each socket is limited to 1 checkbox change per second, enforced via Redis

---

## Project Structure

```
checkbox-v3/
├── checkbox-server.js          # Single entry point — checkbox app (port 4000)
├── drizzle.config.js
├── docker-compose.yml          # Valkey (Redis)
├── public/
│   └── index.html              # Checkbox app UI
└── src/
    ├── common/
    │   └── utils/
    │       └── user-token.js   # verifyToken() — fetches JWKS from ChaiAurAuth and verifies RS256 JWT
    └── modules/
        ├── auth/
        │   └── client.js       # /auth/login and /auth/callback — OIDC Authorization Code flow
        └── checkbox/
            ├── index.js        # getCheckboxes(), initCheckbox() — all Socket.IO logic
            └── redis-connection.js  # Three Redis clients: readwriteRedis, publisher, subscriber
```

---

## How to Run Locally

### 1. Clone and install dependencies

```bash
git clone <repo-url>
cd checkbox-v3
pnpm install
```

### 2. Start Redis

```bash
docker compose up -d
```

### 3. Set up environment variables

```bash
cp .env.example .env
# Edit .env with your values (see Environment Variables section below)
```

### 4. Start the server

```bash
pnpm dev:checkbox
```

Open `http://localhost:4000` — you will be redirected to ChaiAurAuth to sign in automatically.

---

## Environment Variables

```env
# Server port
CHECKBOX_PORT=4000

# Redis connection (leave empty to use localhost:6379)
REDIS_URL=

# ChaiAurAuth OIDC provider
AUTH_SERVICE_URL=https://<your-chaiaurauth-domain>
OIDC_CLIENT_ID=<your-client-id>
OIDC_CLIENT_SECRET=<your-client-secret>
OIDC_REDIRECT_URI=http://localhost:4000/auth/callback
```

| Variable | Description |
|---|---|
| `CHECKBOX_PORT` | Port for the checkbox app |
| `REDIS_URL` | Redis connection URL — falls back to `localhost:6379` if not set |
| `AUTH_SERVICE_URL` | Base URL of the ChaiAurAuth OIDC provider |
| `OIDC_CLIENT_ID` | Client ID registered with ChaiAurAuth |
| `OIDC_CLIENT_SECRET` | Client secret registered with ChaiAurAuth |
| `OIDC_REDIRECT_URI` | Callback URL — must match what's registered in ChaiAurAuth |

---

## Auth Flow

```
1. User visits http://localhost:4000
         │
         ▼
2. requireAuth middleware — no auth_token cookie found
         │
         ▼
3. Redirect to /auth/login
         │
         ▼
4. /auth/login redirects to ChaiAurAuth /o/authorization
   with response_type=code, client_id, redirect_uri, scope=openid profile email
         │
         ▼
5. User signs in on ChaiAurAuth
         │
         ▼
6. ChaiAurAuth redirects to /auth/callback?code=<code>
         │
         ▼
7. /auth/callback exchanges the code for tokens via POST /o/token
   Extracts id_token from the response
         │
         ▼
8. id_token stored as httpOnly cookie: auth_token (sameSite: lax)
         │
         ▼
9. Redirect to http://localhost:4000/
         │
         ▼
10. requireAuth — cookie present, JWT verified against ChaiAurAuth JWKS, req.user populated
    Checkbox app served
```

**Already authenticated users** (valid cookie present) skip steps 2–9 entirely.

**Expired or invalid cookie** — `requireAuth` clears the cookie and restarts from step 3.

---

## WebSocket Flow

```
1. Browser loads checkbox app — Socket.IO client connects to http://localhost:4000
         │
         ▼
2. Socket.IO handshake — browser automatically sends the httpOnly cookie
         │
         ▼
3. io.use() middleware — parses cookie header, extracts auth_token, verifies JWT via JWKS
   Attaches { id, firstName, email } to socket.user
   Unauthenticated sockets are rejected before the connection event fires
         │
         ▼
4. connection event fires — user is authenticated and connected
         │
         ▼
5. On page load — GET /checkboxes fetches full state from Redis and renders all 1000 checkboxes
         │
         ▼
6. User checks/unchecks a checkbox
         │
         ▼
7. Client emits: client:checkbox:change  { id: "checkbox-42", checked: true }
         │
         ▼
8. Server checks rate limit (1 change/second per socket via Redis)
         │
         ▼
9. Server updates Redis state: remoteData[42] = { checked: true, firstName: "John" }
         │
         ▼
10. Server publishes to Redis channel: internal-server:checkbox:change
         │
         ▼
11. Redis subscriber receives the message
         │
         ▼
12. io.emit("server:checkbox:change", { id, checked, firstName })
    — broadcast to ALL connected clients including the sender
         │
         ▼
13. Each client updates that single checkbox in the DOM
    If checked and firstName present — tooltip is updated with the checker's name
    If unchecked — tooltip is cleared
```

---

## Rate Limiting

Each socket is allowed **1 checkbox change per second**, enforced server-side via Redis so it works correctly across multiple server instances.

1. On `client:checkbox:change`, the server reads `last-operation-time:<socketId>` from Redis
2. If `Date.now() - lastOperationTime < 1000ms`, the change is rejected
3. The socket receives `server:error:rate-limit` — a toast notification is shown and the full state is re-fetched to revert any optimistic UI update
4. Otherwise, the timestamp is updated and the change is processed

---

## Redis Setup

Redis is used for two purposes:

1. **Checkbox state storage** — full `{ checked, firstName }[]` array stored under the key `checkbox-state`
2. **Pub/sub broadcast** — changes are published to `internal-server:checkbox:change` and broadcast to all subscribers

Three separate Redis clients are created per process:

```
readwriteRedis  — reads/writes checkbox state + rate limit timestamps
publisher       — publishes checkbox change events
subscriber      — subscribes to checkbox change events and triggers broadcast
```

### Local Redis via Docker

```bash
docker compose up -d
```

Starts a Valkey instance (Redis-compatible) on port `6379`.

### Remote Redis (e.g. Upstash)

```env
REDIS_URL=rediss://default:<password>@<host>:6379
```
