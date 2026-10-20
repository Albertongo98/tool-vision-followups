// src/auth/session.js
// Sesión propia con cookie firmada (HMAC) — sin librería de sesiones nueva,
// Node ya trae crypto. Dos cookies: la de sesión real (post-login) y una
// temporal para el tránsito del login (state/nonce/code_verifier de PKCE
// entre /auth/login y /auth/callback, Logto no nos deja guardar eso en el
// servidor sin una sesión que todavía no existe).
import crypto from 'crypto';

const SECRET = process.env.SESSION_SECRET;
const COOKIE_NAME = process.env.SESSION_COOKIE_NAME || 'tvf_session';
const PENDING_COOKIE_NAME = `${COOKIE_NAME}_pending`;
const SESSION_MAX_AGE_S = 8 * 60 * 60; // 8 horas
const PENDING_MAX_AGE_S = 10 * 60; // 10 minutos — solo dura lo que tarda el login

function sign (value) {
  return crypto.createHmac('sha256', SECRET).update(value).digest('base64url');
}

function encode (payload, maxAgeS) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + (maxAgeS * 1000) })).toString('base64url');
  return `${body}.${sign(body)}`;
}

function decode (cookieValue) {
  if (!cookieValue) return null;
  const [body, sig] = cookieValue.split('.');
  if (!body || !sig) return null;
  // timingSafeEqual exige mismo tamaño — si no coincide, ya es inválida.
  const expected = sign(body);
  if (expected.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function parseCookies (req) {
  const header = req.headers.cookie;
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

// Secure exige HTTPS — en Railway siempre hay HTTPS (RAILWAY_ENVIRONMENT
// viene seteado); en local (npm run start, sin esa variable) se omite, si no
// el navegador ignora la cookie entera y el login nunca "pega".
const IS_PRODUCTION = Boolean(process.env.RAILWAY_ENVIRONMENT);

function setCookie (res, name, value, maxAgeS) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeS}`];
  if (IS_PRODUCTION) parts.push('Secure');
  const existing = res.getHeader('Set-Cookie');
  const list = existing ? (Array.isArray(existing) ? existing : [existing]) : [];
  res.setHeader('Set-Cookie', [...list, parts.join('; ')]);
}

function clearCookie (res, name) {
  const base = `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${IS_PRODUCTION ? '; Secure' : ''}`;
  res.setHeader('Set-Cookie', [
    ...(Array.isArray(res.getHeader('Set-Cookie')) ? res.getHeader('Set-Cookie') : []),
    base
  ]);
}

export function ssoConfigured () {
  return Boolean(SECRET && process.env.ISSUER_ENDPOINT && process.env.APP_ID);
}

export function getSession (req) {
  if (!SECRET) return null;
  return decode(parseCookies(req)[COOKIE_NAME]);
}

export function setSession (res, { sub, roles }) {
  setCookie(res, COOKIE_NAME, encode({ sub, roles }, SESSION_MAX_AGE_S), SESSION_MAX_AGE_S);
}

export function clearSession (res) {
  clearCookie(res, COOKIE_NAME);
}

export function getPending (req) {
  return decode(parseCookies(req)[PENDING_COOKIE_NAME]);
}

export function setPending (res, data) {
  setCookie(res, PENDING_COOKIE_NAME, encode(data, PENDING_MAX_AGE_S), PENDING_MAX_AGE_S);
}

export function clearPending (res) {
  clearCookie(res, PENDING_COOKIE_NAME);
}
