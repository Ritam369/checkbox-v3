import jwt from 'jsonwebtoken';
import jwksClient from 'jwks-rsa';

const client = jwksClient({
  jwksUri: `${process.env.AUTH_SERVICE_URL}/o/certs`
});

// Fetch the first key directly, ignoring 'kid'
async function getKey(header, callback) {
  try {
    const keys = await client.getSigningKeys();
    
    // DEBUG/SAFETY: Ensure keys were actually returned
    if (!keys || keys.length === 0) {
      return callback(new Error("No signing keys found at JWKS endpoint"));
    }
    
    const signingKey = keys[0].getPublicKey();
    callback(null, signingKey);
  } catch (err) {
    callback(err);
  }
}

export function verifyToken(token) {
  return new Promise((resolve, reject) => {
    jwt.verify(token, getKey, {}, function(err, decoded) {
      if (err) reject(err);
      else resolve(decoded);
    });
  });
}