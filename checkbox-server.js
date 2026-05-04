import http from "node:http";
import path from "node:path";
import express from "express";
import cookieParser from "cookie-parser";
import { Server } from "socket.io";
import "dotenv/config";

import { verifyToken } from "./src/common/utils/user-token.js";
import { initCheckbox, getCheckboxes } from "./src/modules/checkbox/index.js";
import authRouter from "./src/modules/auth/client.js";

const main = async () => {
  const app = express();
  const httpServer = http.createServer(app);
  const io = new Server(httpServer);

  app.use(express.json());
  app.use(cookieParser());

  // 1. Mount authRouter BEFORE requireAuth!
  // This ensures /auth/login and /auth/callback bypass the auth check.
  app.use("/auth", authRouter);

  // 2. Define requireAuth middleware
  const requireAuth = async (req, res, next) => {
    const token = req.cookies?.auth_token; 
    
    if (!token) {
      console.log(`Unauthenticated request to ${req.path} redirecting to ChaiAurAuth`);
      return res.redirect("/auth/login"); 
    }

    try {
      const claims = await verifyToken(token);
      req.user = {
        id: claims.sub,
        firstName: claims.name,
        email: claims.email,
      };
      next();
    } catch (err) {
      // FIX: Add detailed debug logging here
      console.log(`[AUTH ERROR] Verification failed! Reason: ${err.message}`);
      console.log(`[AUTH ERROR] Problematic token was: ${token}`);
      
      res.clearCookie("auth_token"); 
      return res.redirect("/auth/login");
    }
  };

  // 3. Protected routes (requireAuth is applied here)
  app.get("/", requireAuth, (req, res) => {
    res.sendFile(path.resolve("./public/index.html"));
  });

  app.use(express.static(path.resolve("./public"))); 

  app.get("/health", (req, res) => {
    res.json({ healthy: true });
  });

  app.get("/checkboxes", requireAuth, getCheckboxes);

  // Socket.IO
  await initCheckbox(io);

  const port = process.env.CHECKBOX_PORT || 4000;
  httpServer.listen(port, () =>
    console.log(`Checkbox server running on http://localhost:${port}`),
  );
};

main();