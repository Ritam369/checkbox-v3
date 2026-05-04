import express from 'express'
import axios from 'axios'

const router = express.Router();

// 1. Redirect to ChaiAurAuth
router.get('/login', (req, res) => {
    const authUrl = new URL(`${process.env.AUTH_SERVICE_URL}/o/authorization`);
    authUrl.searchParams.append('response_type', 'code');
    authUrl.searchParams.append('client_id', process.env.OIDC_CLIENT_ID);
    authUrl.searchParams.append('redirect_uri', process.env.OIDC_REDIRECT_URI);
    authUrl.searchParams.append('scope', 'openid profile email');

    res.redirect(authUrl.toString());
});

// 2. Handle the Callback
router.get('/callback', async (req, res) => {
    const { code } = req.query;

    try {
        const tokenResponse = await axios.post(`${process.env.AUTH_SERVICE_URL}/o/token`, {
            grant_type: 'authorization_code',
            client_id: process.env.OIDC_CLIENT_ID,
            client_secret: process.env.OIDC_CLIENT_SECRET,
            redirect_uri: process.env.OIDC_REDIRECT_URI,
            code: code
        });

        // FIX: Extract from tokenResponse.data.data
        const { access_token, id_token } = tokenResponse.data.data;

        // DEBUG: Print to the terminal to confirm the token arrived safely
        console.log("Token Exchange Successful! ID Token exists:", !!id_token);

        // Store token in an HTTP-only cookie
        res.cookie('auth_token', id_token, { httpOnly: true });
        res.redirect('/'); 
    } catch (error) {
        console.error("Token exchange error:", error.response?.data || error.message);
        res.status(500).send('Authentication failed');
    }
});

export default router;