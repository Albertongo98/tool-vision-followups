// scripts/test_session.js
// Self-check de la firma de cookies de sesión (src/auth/session.js) — sin
// red, sin Postgres. Verifica: ida y vuelta normal, detecta manipulación,
// y expira.
import assert from 'assert';

process.env.SESSION_SECRET = 'test-secret-solo-para-esta-prueba';
process.env.SESSION_COOKIE_NAME = 'test_session';

const { setSession, getSession, clearSession } = await import('../src/auth/session.js');

function fakeReqRes (cookieHeader) {
  const headers = {};
  const req = { headers: cookieHeader ? { cookie: cookieHeader } : {} };
  const res = {
    getHeader: (name) => headers[name],
    setHeader: (name, value) => { headers[name] = value; }
  };
  return { req, res, headers };
}

// 1) Ida y vuelta normal
{
  const { res, headers } = fakeReqRes();
  setSession(res, { sub: 'user-1', roles: ['quality.engineer'] });
  const cookieLine = headers['Set-Cookie'][0];
  const cookieValue = cookieLine.split(';')[0].split('=')[1];
  const { req } = fakeReqRes(`${process.env.SESSION_COOKIE_NAME}=${cookieValue}`);
  const session = getSession(req);
  assert.strictEqual(session.sub, 'user-1');
  assert.deepStrictEqual(session.roles, ['quality.engineer']);
  console.log('✓ ida y vuelta normal');
}

// 2) Cookie manipulada (cambia un carácter de la firma) — debe rechazarse
{
  const { res, headers } = fakeReqRes();
  setSession(res, { sub: 'user-2', roles: [] });
  const cookieValue = decodeURIComponent(headers['Set-Cookie'][0].split(';')[0].split('=')[1]);
  const tampered = cookieValue.slice(0, -1) + (cookieValue.slice(-1) === 'a' ? 'b' : 'a');
  const { req } = fakeReqRes(`${process.env.SESSION_COOKIE_NAME}=${encodeURIComponent(tampered)}`);
  assert.strictEqual(getSession(req), null, 'una cookie manipulada no debe validar');
  console.log('✓ cookie manipulada se rechaza');
}

// 3) Sin cookie — no hay sesión
{
  const { req } = fakeReqRes();
  assert.strictEqual(getSession(req), null);
  console.log('✓ sin cookie no hay sesión');
}

// 4) clearSession manda Max-Age=0
{
  const { res } = fakeReqRes();
  clearSession(res);
  const cleared = res.getHeader('Set-Cookie').some((c) => c.includes('Max-Age=0'));
  assert.ok(cleared, 'clearSession debe expirar la cookie');
  console.log('✓ clearSession expira la cookie');
}

console.log('\nTodos los checks de sesión pasaron.');
