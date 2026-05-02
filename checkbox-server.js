import http from "node:http";
import path from "node:path";

import express from "express";
import cookieParser from "cookie-parser";
import { Server } from "socket.io";
import "dotenv/config";

import { verifyToken } from "./src/common/utils/user-token.js";
import { initCheckbox, getCheckboxes } from "./src/modules/checkbox/index.js";

//websockets can't be directly used by express server
//to have websockets, we need node:http server
//here express is used for handling HTTP requests

const main = async () => {
  const app = express();
  const httpServer = http.createServer(app);
  const io = new Server(httpServer);

  app.use(express.json());
  app.use(cookieParser());

  const OIDC_URL = `http://localhost:${process.env.OIDC_PORT ?? 8000}`;
  const APP_URL = `http://localhost:${process.env.CHECKBOX_PORT ?? 4000}`;

  // ── Auth middleware ──────────────────────────────────────────────────────────
  // Protects all routes below it. If no valid token cookie, redirect to OIDC server sign-in.
  // After successful sign-in, the OIDC sign-in controller redirects back to
  // /set-cookie?token=... so the cookie gets set and the user lands on the checkbox app.
  const requireAuth = (req, res, next) => {
    const token = req.cookies?.token;

    if (!token) {
      // Redirect to OIDC server login page, passing this server's /set-cookie as redirect_uri
      // so the OIDC sign-in controller knows where to send the token after successful login
      const redirectUri = `${APP_URL}/set-cookie`;
      console.log(
        `Unauthenticated request to ${req.path} — redirecting to OIDC server`,
      );
      return res.redirect(
        `${OIDC_URL}/o/authenticate?redirect_uri=${encodeURIComponent(redirectUri)}`,
      );
    }

    try {
      const claims = verifyToken(token);
      req.user = {
        id: claims.sub,
        firstName: claims.given_name,
        email: claims.email,
      };
      next();
    } catch (err) {
      // Token is invalid or expired — clear the bad cookie and redirect to OIDC sign-in
      console.log(`Invalid token cookie — clearing and redirecting:`, err.message);
      res.clearCookie("token");
      const redirectUri = `${APP_URL}/set-cookie`;
      return res.redirect(
        `${OIDC_URL}/o/authenticate?redirect_uri=${encodeURIComponent(redirectUri)}`,
      );
    }
  };

  // ── /set-cookie ──────────────────────────────────────────────────────────────
  // The OIDC sign-in controller redirects here after successful login with ?token=JWT
  // We set the JWT as an httpOnly cookie and redirect to the checkbox app
  app.get("/set-cookie", (req, res) => {
    const { token } = req.query;

    if (!token) {
      console.log("/set-cookie called without a token — redirecting to OIDC sign-in");
      return res.redirect(`${OIDC_URL}/o/authenticate`);
    }

    try {
      // Verify the token before setting it — don't trust unverified tokens
      verifyToken(token);
    } catch (err) {
      console.log("/set-cookie received invalid token:", err.message);
      return res.status(400).send("Invalid token");
    }

    // httpOnly: JS on the page cannot read this cookie (XSS protection)
    // sameSite: lax — allows the redirect from the OIDC server to carry the cookie
    res.cookie("token", token, {
      httpOnly: true,
      sameSite: "lax",
      // secure: true, // uncomment in production (requires HTTPS)
      maxAge: 60 * 60 * 1000, // 1 hour — matches JWT exp
    });

    console.log(`Cookie set — redirecting to checkbox app`);
    return res.redirect("/");
  });

  // ── Protected static files (the checkbox app) ────────────────────────────────
  // express.static doesn't support per-request middleware, so we guard the root route
  app.get("/", requireAuth, (req, res) => {
    res.sendFile(path.resolve("./public/index.html"));
  });

  // All other static assets (JS, CSS etc.) don't need auth — only the HTML entry point does
  app.use(express.static(path.resolve("./public"))); //this is a middleware which will help the server serve static files that are within the public folder, je routes gulo index.js e mention ache segulo toh thikache jegulo nei taar jonno public folder er modhye thaka files gulote check korbe (by default public folder er modhye thaka index.html er kachei aage jabe)

  app.get("/health", (req, res) => {
    res.json({ healthy: true });
  });

  // Returns the full checkbox state array — used on initial page load
  app.get("/checkboxes", requireAuth, getCheckboxes);

  // ── Socket.IO (checkbox real-time logic) ─────────────────────────────────────
  await initCheckbox(io);

  const port = process.env.CHECKBOX_PORT || 4000;

  httpServer.listen(port, () =>
    console.log(`Checkbox server running on http://localhost:${port}`),
  );
};

main();
