# Checkbox-v3

A real-time collaborative checkbox app where 1000 checkboxes are shared across all connected users. Built with a custom OIDC authentication server, WebSockets, Redis pub/sub, and PostgreSQL — all within a single codebase with two separate server entry points.

---

## Project Overview

Any user who visits the app must authenticate first. Once signed in, they can check or uncheck any of the 1000 checkboxes. Every change is broadcast in real time to all connected users via WebSockets. Hovering over a checked checkbox shows the first name of the last person who checked it. The authentication server is independent — if the checkbox server goes down, already authenticated users retain their session and can resume as soon as it comes back up.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Runtime | Node.js (ESM) |
| HTTP framework | Express v5 |
| WebSockets | Socket.IO v4 |
| Authentication | Custom OIDC server — RS256 JWT, httpOnly cookie |
| Database | PostgreSQL 17 (via Docker) |
| ORM | Drizzle ORM |
| Cache / Pub-Sub | Redis (Valkey via Docker) |
| Redis client | ioredis |
| Package manager | pnpm |

---

## Features Implemented

- **OIDC authentication server** — sign up, sign in, userinfo endpoint, JWKS endpoint, OpenID discovery endpoint
> Note: **No OAuth2.0** — Implemented OIDC protocol but couldn't apply OAuth2.0 as I can't deploy my site, though I built it properly and it's working properly in local enviroment, but due to no deployment, I had to use OIDC code in this codebase.
- **RS256 JWT** — tokens signed with a private key, verified with the public key
- **httpOnly cookie session** — JWT stored as a cookie, never accessible to JavaScript (XSS protection)
- **Protected routes** — unauthenticated requests to the checkbox app are redirected to the OIDC server
- **`/set-cookie` endpoint** — receives the token from the OIDC server after sign-in and sets the cookie
- **Real-time checkbox sync** — Socket.IO broadcasts every change to all connected clients instantly
- **Redis pub/sub** — decouples the checkbox state update from the broadcast, making it horizontally scalable
- **Checkbox state persistence** — full state stored in Redis as `{ checked, firstName }[]`, survives server restarts
- **Checker attribution** — hovering over a checked checkbox shows the first name of the last user who checked it
- **Per-socket rate limiting** — each socket is limited to 1 checkbox change per second, enforced via Redis
- **Checkbox server down detection** — if the checkbox server is down at sign-in time, the OIDC sign-in page shows a clear error instead of hanging silently

---

## Project Structure

```
checkbox-v3/
├── checkbox-server.js        # Entry point — checkbox app (port 4000)
├── oidc-server.js            # Entry point — OIDC auth server (port 8000)
├── drizzle.config.js
├── key-gen.sh                # Generates RSA key pair into cert/
├── docker-compose.yml        # Postgres + Valkey (Redis)
├── public/
│   ├── index.html            # Checkbox app UI
│   ├── authenticate.html     # Sign-in page (served by OIDC server)
│   └── signup.html           # Sign-up page (served by OIDC server)
└── src/
    ├── common/
    │   ├── db/
    │   │   ├── index.js      # Drizzle client
    │   │   └── schema.js     # Users table schema
    │   └── utils/
    │       ├── cert.js       # Reads PRIVATE_KEY + PUBLIC_KEY from .env paths
    │       └── user-token.js # verifyToken() — RS256 JWT verification
    └── modules/
        ├── checkbox/
        │   ├── index.js      # getCheckboxes(), initCheckbox() — all Socket.IO logic
        │   └── redis-connection.js  # Three Redis channels: readwrite, publisher, subscriber
        └── oidc/
            ├── controllers.js  # getOpenIdConfig, getJwks, signIn, signUp, getUserInfo
            └── routes.js       # All OIDC routes fully qualified and mounted at root
```

---

## How to Run Locally

### 1. Clone and install dependencies

```bash
git clone <repo-url>
cd checkbox-v3
pnpm install
```

### 2. Generate RSA key pair

```bash
chmod +x key-gen.sh
./key-gen.sh
```

This creates `cert/private-key.pem` and `cert/public-key.pub`.

### 3. Start Postgres and Redis

```bash
docker compose up -d
```

### 4. Set up environment variables

```bash
cp .env.example .env
# Edit .env with your values (see Environment Variables section below)
```

### 5. Run database migrations

```bash
pnpm db:migrate
```

### 6. Start both servers (in separate terminals)

```bash
# Terminal 1 — OIDC server
pnpm dev:oidc

# Terminal 2 — Checkbox server
pnpm dev:checkbox
```

- OIDC server: `http://localhost:8000`
- Checkbox app: `http://localhost:4000`

Open `http://localhost:4000` in your browser — you will be redirected to sign in automatically.

---

## Environment Variables

Create a `.env` file in the project root with the following:

```env
# Server ports
CHECKBOX_PORT=4000
OIDC_PORT=8000

# PostgreSQL connection string
DATABASE_URL=postgres://<DB_USER>:<DB_PASSWORD>@localhost:5432/<DB_NAME>

# Redis connection (leave empty to use localhost:6379, or set a remote URL)
REDIS_URL=

# Paths to RSA keys generated by key-gen.sh
PRIVATE_KEY_PATH=./cert/private-key.pem
PUBLIC_KEY_PATH=./cert/public-key.pub
```

| Variable | Required by | Description |
|---|---|---|
| `CHECKBOX_PORT` | Both servers | Port for the checkbox app |
| `OIDC_PORT` | Both servers | Port for the OIDC auth server |
| `DATABASE_URL` | Both servers | PostgreSQL connection string |
| `REDIS_URL` | Checkbox server | Redis connection URL — falls back to `localhost:6379` if not set |
| `PRIVATE_KEY_PATH` | OIDC server | Path to RSA private key — used to sign JWTs |
| `PUBLIC_KEY_PATH` | Both servers | Path to RSA public key — used to verify JWTs |

---

## Redis Setup

Redis is used for two purposes:

1. **Checkbox state storage** — the full array of `{ checked, firstName }` objects is stored under the key `checkbox-state`
2. **Pub/sub broadcast** — when a checkbox changes, the update is published to the `internal-server:checkbox:change` channel and all subscriber instances subscribes it.

Three separate Redis channels are created per process:

```
readwriteRedis  — reads and writes checkbox state + rate limit timestamps
publisher       — publishes checkbox change events
subscriber      — subscribes to checkbox change events and triggers broadcast
```

### Local Redis via Docker

```bash
docker compose up -d
```

This starts a Valkey instance (Redis-compatible) on port `6379`.

### Remote Redis (e.g. Upstash)

Set `REDIS_URL` in `.env` to your remote Redis URL:

```env
REDIS_URL=rediss://default:<password>@<host>:6379
```

---

## Auth Flow Explanation

```
1. User visits http://localhost:4000
         │
         ▼
2. requireAuth middleware — no token cookie found
         │
         ▼
3. Redirect to http://localhost:8000/o/authenticate?redirect_uri=http://localhost:4000/set-cookie
         │
         ▼
4. User fills in sign-in form on the OIDC server
         │
         ▼
5. POST /o/authenticate/sign-in — credentials verified against PostgreSQL
   RS256 JWT issued with claims: sub, email, given_name, family_name, exp
         │
         ▼
6. OIDC server responds: { redirect: "http://localhost:4000/set-cookie?token=<JWT>" }
         │
         ▼
7. Browser follows redirect to http://localhost:4000/set-cookie?token=<JWT>
         │
         ▼
8. /set-cookie — verifies the JWT using the public key before trusting it
   Sets httpOnly cookie: token=<JWT> (1 hour expiry, sameSite: lax)
         │
         ▼
9. Redirect to http://localhost:4000/
         │
         ▼
10. requireAuth — cookie present, JWT verified, req.user populated
    Checkbox app served
```

**Already authenticated users** (valid cookie present) skip steps 2–9 entirely and go straight to step 10 — even if the OIDC server is down.

**Expired or invalid cookie** — `requireAuth` clears the cookie and restarts from step 3.

---

## WebSocket Flow Explanation

```
1. Browser loads checkbox app — Socket.IO client connects to http://localhost:4000
         │
         ▼
2. Socket.IO handshake — browser automatically sends the httpOnly cookie in the request headers
         │
         ▼
3. io.use() middleware — parses cookie header manually, extracts token, verifies JWT
   Attaches { id, firstName, email } to socket.user
   Unauthenticated sockets are rejected before the connection event fires
         │
         ▼
4. connection event fires — user is now connected and authenticated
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
8. Server checks rate limit (see Rate Limiting section)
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

## Rate Limiting Logic

Each socket is allowed **1 checkbox change per second**. This is enforced server-side using Redis so it works correctly even across multiple server instances.

**How it works:**

1. When a `client:checkbox:change` event arrives, the server reads the key `last-operation-time:<socketId>` from Redis
2. If the key exists and `Date.now() - lastOperationTime < 1000ms`, the change is rejected
3. The socket receives a `server:error:rate-limit` event with the message: *"Please wait 1 second before changing another checkbox"*
4. A toast notification is shown on the client
5. The full checkbox state is re-fetched from the server to revert any optimistic UI update

If the rate limit is not hit, the timestamp is updated in Redis with `SET last-operation-time:<socketId> <Date.now()>` before processing the change.

---

## OIDC Endpoints

| Method | Path | Description |
|---|---|---|
| `GET` | `/.well-known/openid-configuration` | OIDC discovery — lists all endpoint URLs |
| `GET` | `/.well-known/jwks.json` | Public key as JWK set for external token verification |
| `GET` | `/o/authenticate` | Sign-in HTML page |
| `POST` | `/o/authenticate/sign-in` | Verify credentials, issue JWT, redirect to `redirect_uri` |
| `POST` | `/o/authenticate/sign-up` | Register a new user |
| `GET` | `/o/userinfo` | Return user profile from a valid `Bearer` token |
| `GET` | `/health` | Health check |

---
