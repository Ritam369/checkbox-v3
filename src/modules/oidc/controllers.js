import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import JWT from "jsonwebtoken";
import jose from "node-jose";
import { db } from "../../common/db/index.js";
import { usersTable } from "../../common/db/schema.js";
import { PRIVATE_KEY, PUBLIC_KEY } from "../../common/utils/cert.js";

const ISSUER = `http://localhost:${process.env.OIDC_PORT ?? 8000}`;

/**
 * GET /.well-known/openid-configuration
 * OIDC discovery endpoint — tells clients where all the OIDC endpoints are
 */
export function getOpenIdConfig(req, res) {
  return res.json({
    issuer: ISSUER,
    authorization_endpoint: `${ISSUER}/o/authenticate`,
    userinfo_endpoint: `${ISSUER}/o/userinfo`,
    jwks_uri: `${ISSUER}/.well-known/jwks.json`,
  });
}

/**
 * GET /.well-known/jwks.json
 * Exposes the public key as a JWK set so any client can verify tokens without
 * needing the raw PEM file
 */
export async function getJwks(req, res) {
  const key = await jose.JWK.asKey(PUBLIC_KEY, "pem");
  return res.json({ keys: [key.toJSON()] });
}

/**
 * POST /o/authenticate/sign-in
 * Verifies credentials, issues a signed RS256 JWT.
 * If redirect_uri is provided (sent by the checkbox app's requireAuth middleware),
 * responds with { redirect: "<redirect_uri>?token=<JWT>" } so the browser can
 * be sent to /set-cookie on the checkbox server to set the httpOnly cookie.
 * Falls back to returning { token } as JSON for API / testing use.
 */
export async function signIn(req, res) {
  const { email, password, redirect_uri } = req.body;

  if (!email || !password) {
    res.status(400).json({ message: "Email and password are required." });
    return;
  }

  const [user] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.email, email))
    .limit(1);

  if (!user || !user.password || !user.salt) {
    res.status(401).json({ message: "Invalid email or password." });
    return;
  }

  const hash = crypto
    .createHash("sha256")
    .update(password + user.salt)
    .digest("hex");

  if (hash !== user.password) {
    res.status(401).json({ message: "Invalid email or password." });
    return;
  }

  const now = Math.floor(Date.now() / 1000);

  const claims = {
    iss: ISSUER,
    sub: user.id,
    email: user.email,
    email_verified: String(user.emailVerified ?? false),
    exp: now + 3600,
    given_name: user.firstName ?? "",
    family_name: user.lastName ?? undefined,
    name: [user.firstName, user.lastName].filter(Boolean).join(" "),
  };

  const token = JWT.sign(claims, PRIVATE_KEY, { algorithm: "RS256" });

  // If a redirect_uri was provided (e.g. from the checkbox app's /set-cookie),
  // redirect there with the token so the client app can set it as a cookie.
  // Otherwise fall back to returning the token as JSON (useful for API clients / testing).
  if (redirect_uri) {
    console.log(`Sign-in successful for ${user.email} — redirecting to ${redirect_uri}`);
    return res.json({ redirect: `${redirect_uri}?token=${token}` });
  }

  res.json({ token });
}

/**
 * POST /o/authenticate/sign-up
 * Registers a new user.
 */
export async function signUp(req, res) {
  const { firstName, lastName, email, password } = req.body;

  if (!email || !password || !firstName) {
    res
      .status(400)
      .json({ message: "First name, email, and password are required." });
    return;
  }

  const [existing] = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(eq(usersTable.email, email))
    .limit(1);

  if (existing) {
    res
      .status(409)
      .json({ message: "An account with this email already exists." });
    return;
  }

  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto
    .createHash("sha256")
    .update(password + salt)
    .digest("hex");

  await db.insert(usersTable).values({
    firstName,
    lastName: lastName ?? null,
    email,
    password: hash,
    salt,
  });

  res.status(201).json({ ok: true });
}

/**
 * GET /o/userinfo
 * Returns the user's profile claims from a valid Bearer token.
 * Standard OIDC userinfo endpoint.
 */
export async function getUserInfo(req, res) {
  const authHeader = req.headers.authorization;

  if (!authHeader?.startsWith("Bearer ")) {
    res
      .status(401)
      .json({ message: "Missing or invalid Authorization header." });
    return;
  }

  const token = authHeader.slice(7);

  let claims;
  try {
    claims = JWT.verify(token, PUBLIC_KEY, { algorithms: ["RS256"] });
  } catch {
    res.status(401).json({ message: "Invalid or expired token." });
    return;
  }

  const [user] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, claims.sub))
    .limit(1);

  if (!user) {
    res.status(404).json({ message: "User not found." });
    return;
  }

  res.json({
    sub: user.id,
    email: user.email,
    email_verified: user.emailVerified,
    given_name: user.firstName,
    family_name: user.lastName,
    name: [user.firstName, user.lastName].filter(Boolean).join(" "),
  });
}
