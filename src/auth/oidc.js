// src/auth/oidc.js
// Login real contra Logto (Runbook IsoTools, Sección B, Opción A: traduce
// las variables que Railway ya trae de Logto a los nombres que usa
// openid-client, sin duplicar variables).
import * as client from 'openid-client';
import { setPending, getPending, clearPending, setSession, getSession, clearSession, ssoConfigured } from './session.js';

function resolveAuthConfig (env = process.env) {
  return {
    issuer: (env.OIDC_ISSUER || env.ISSUER_ENDPOINT)?.trim(),
    clientId: env.OIDC_CLIENT_ID || env.APP_ID,
    clientSecret: env.OIDC_CLIENT_SECRET || env.APP_SECRETS,
    redirectUri: env.OIDC_REDIRECT_URI,
    postLogoutRedirectUri: env.OIDC_POST_LOGOUT_REDIRECT_URI,
    scopes: env.OIDC_SCOPES || 'openid roles'
  };
}

let configPromise = null;
function getConfig () {
  if (!configPromise) {
    const { issuer, clientId, clientSecret } = resolveAuthConfig();
    configPromise = client.discovery(new URL(issuer), clientId, clientSecret);
  }
  return configPromise;
}

export { ssoConfigured, getSession };

export async function handleLogin (req, res, url) {
  const { redirectUri, scopes } = resolveAuthConfig();
  const config = await getConfig();

  const codeVerifier = client.randomPKCECodeVerifier();
  const codeChallenge = await client.calculatePKCECodeChallenge(codeVerifier);
  const state = client.randomState();
  const nonce = client.randomNonce();
  const returnTo = url.searchParams.get('returnTo') || '/';

  setPending(res, { state, nonce, codeVerifier, returnTo });

  const authUrl = client.buildAuthorizationUrl(config, {
    redirect_uri: redirectUri,
    scope: scopes,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    state,
    nonce
  });

  res.writeHead(302, { Location: authUrl.href });
  res.end();
}

export async function handleCallback (req, res) {
  const { redirectUri } = resolveAuthConfig();
  const pending = getPending(req);
  if (!pending) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Sesión de login expirada o inválida — intenta de nuevo desde /auth/login');
  }
  clearPending(res);

  const config = await getConfig();
  const currentUrl = new URL(req.url, redirectUri);
  const tokens = await client.authorizationCodeGrant(config, currentUrl, {
    expectedState: pending.state,
    expectedNonce: pending.nonce,
    pkceCodeVerifier: pending.codeVerifier
  });

  const claims = tokens.claims();
  setSession(res, { sub: claims.sub, roles: claims.roles || [] });

  res.writeHead(302, { Location: pending.returnTo || '/' });
  res.end();
}

export async function handleLogout (req, res) {
  const { postLogoutRedirectUri } = resolveAuthConfig();
  clearSession(res);
  try {
    const config = await getConfig();
    const meta = config.serverMetadata();
    if (meta.end_session_endpoint) {
      const endUrl = client.buildEndSessionUrl(config, { post_logout_redirect_uri: postLogoutRedirectUri });
      res.writeHead(302, { Location: endUrl.href });
      return res.end();
    }
  } catch {
    // si Logto no responde, igual se limpia la sesión local y se manda a casa
  }
  res.writeHead(302, { Location: postLogoutRedirectUri || '/' });
  res.end();
}

export function handleMe (req, res) {
  const session = getSession(req);
  if (!session) {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'authentication_required', login_url: '/auth/login' }));
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ authenticated: true, sub: session.sub, roles: session.roles || [] }));
}
