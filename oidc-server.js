import express from "express";
import "dotenv/config";

import oidcRouter from "./src/modules/oidc/routes.js";

const app = express();

app.use(express.json());

app.get("/health", (req, res) =>
  res.json({ message: "OIDC server is healthy", healthy: true }),
);

// ── OIDC routes ──────────────────────────────────────────────────────────────
// All routes are fully qualified inside routes.js:
//   GET  /.well-known/openid-configuration
//   GET  /.well-known/jwks.json
//   GET  /o/authenticate          (sign-in HTML page)
//   POST /o/authenticate/sign-in
//   POST /o/authenticate/sign-up
//   GET  /o/userinfo
app.use(oidcRouter);

const port = process.env.OIDC_PORT || 8000;

app.listen(port, () =>
  console.log(`OIDC server running on http://localhost:${port}`),
);
