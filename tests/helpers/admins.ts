import request from 'supertest';
import app from '../../src/app';
import { Admin } from '../../src/app/modules/admin/admin.model';
import { AdminRole } from '../../src/app/modules/admin/admin.constants';

export const ADMIN_PASSWORD = 'studio-pass-1';

export const createAdmin = (
  email = 'amanda@romu.test',
  { role = 'owner', isActive = true, name = 'Amanda' }: { role?: AdminRole; isActive?: boolean; name?: string } = {},
) => Admin.create({ name, email, password: ADMIN_PASSWORD, role, isActive });

// The refresh cookie as the browser sends it back (`name=value`).
export const refreshCookieOf = (res: request.Response) => {
  const raw = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  const cookie = raw.find((c) => c.startsWith('romu_admin_rt='));
  return cookie ? cookie.split(';')[0] : undefined;
};

export const setCookieHeader = (res: request.Response) =>
  ([] as string[]).concat(res.headers['set-cookie'] ?? []).join('\n');

export const loginAdmin = async (email = 'amanda@romu.test', keepSignedIn = false, password = ADMIN_PASSWORD) => {
  const res = await request(app)
    .post('/api/v1/admin/auth/login')
    .send({ email, password, keepSignedIn })
    .expect(200);
  return { accessToken: res.body.data.accessToken as string, cookie: refreshCookieOf(res)!, res };
};

// Signed-in owner for Studio API tests.
export const studio = async (email = 'amanda@romu.test') => {
  const admin = await createAdmin(email);
  const { accessToken } = await loginAdmin(email);
  const call = (method: 'get' | 'post' | 'patch' | 'put' | 'delete', url: string) =>
    request(app)[method](`/api/v1/admin${url}`).set('Authorization', `Bearer ${accessToken}`);
  return { admin, accessToken, call };
};
