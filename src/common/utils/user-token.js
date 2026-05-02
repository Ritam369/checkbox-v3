import JWT from "jsonwebtoken";
import { PUBLIC_KEY } from "./cert.js";

/**
 * Verifies a JWT token issued by this server's sign-in endpoint.
 * Returns the decoded claims if valid, throws otherwise.
 *
 * JWTClaims shape:
 * {
 *   iss: string,
 *   sub: string,       // userId
 *   email: string,
 *   email_verified: string,
 *   exp: number,
 *   given_name: string,  // firstName
 *   family_name?: string,
 *   name: string,
 *   picture?: string,
 * }
 */
export function verifyToken(token) {
  return JWT.verify(token, PUBLIC_KEY, { algorithms: ["RS256"] });
}
