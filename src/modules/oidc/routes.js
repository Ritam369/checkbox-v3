import path from "node:path";
import { Router } from "express";
import {
  signIn,
  signUp,
  getUserInfo,
  getJwks,
  getOpenIdConfig,
} from "./controllers.js";

const router = Router();

// ── OIDC discovery ────────────────────────────────────────────────────────────
// GET /.well-known/openid-configuration — tells clients where all OIDC endpoints live
router.get("/.well-known/openid-configuration", getOpenIdConfig);

// GET /.well-known/jwks.json — exposes the public key as a JWK set for token verification
router.get("/.well-known/jwks.json", getJwks);

// ── Authentication endpoints ──────────────────────────────────────────────────
// GET /o/authenticate — serves the sign-in HTML page
router.get("/o/authenticate", (req, res) =>
  res.sendFile(path.resolve("public", "authenticate.html")),
);

// GET /signup.html — serves the sign-up HTML page
router.get("/signup.html", (req, res) =>
  res.sendFile(path.resolve("public", "signup.html")),
);

// POST /o/authenticate/sign-in — verifies credentials, issues JWT, redirects to redirect_uri
router.post("/o/authenticate/sign-in", signIn);

// POST /o/authenticate/sign-up — registers a new user
router.post("/o/authenticate/sign-up", signUp);

// ── Userinfo endpoint ─────────────────────────────────────────────────────────
// GET /o/userinfo — returns user profile from a valid Bearer token
router.get("/o/userinfo", getUserInfo);

export default router;
