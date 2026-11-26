// Representative invalid requests, one per kind of Zod rule the apps can
// hit. Used by validationShape.test.ts to pin the 400 response bodies, so a
// Zod upgrade can't change what the apps receive.
export type Who = 'anon' | 'user' | 'admin';
export interface ValidationCase {
  name: string;
  who: Who;
  method: 'get' | 'post' | 'patch' | 'put' | 'delete';
  url: string;
  body?: unknown;
}

const longName = 'x'.repeat(21);

export const VALIDATION_CASES: ValidationCase[] = [
  { name: 'signup: missing fields', who: 'anon', method: 'post', url: '/users/create', body: {} },
  { name: 'signup: bad email and weak password', who: 'anon', method: 'post', url: '/users/create', body: { email: 'bad', password: 'short' } },
  { name: 'login: wrong types', who: 'anon', method: 'post', url: '/auth/login', body: { email: 5, password: true } },
  { name: 'refresh: missing token', who: 'anon', method: 'post', url: '/auth/refresh', body: {} },
  { name: 'contact form: empty', who: 'anon', method: 'post', url: '/contactUs', body: {} },
  { name: 'help: unknown language', who: 'anon', method: 'get', url: '/app/help?lang=de' },
  { name: 'legal: unknown type', who: 'anon', method: 'get', url: '/app/legal/cookies' },
  { name: 'preferences: bad time and unknown key', who: 'user', method: 'patch', url: '/app/notifications/preferences', body: { reminderTime: '25:00', other: 1 } },
  { name: 'preferences: empty body', who: 'user', method: 'patch', url: '/app/notifications/preferences', body: {} },
  { name: 'session start: missing fields', who: 'user', method: 'post', url: '/app/sessions/start', body: {} },
  { name: 'onboarding: unknown goal', who: 'user', method: 'patch', url: '/users/me/onboarding', body: { goal: 'flying' } },
  { name: 'delete account: wrong confirmation', who: 'user', method: 'delete', url: '/users/me', body: { confirm: 'delete' } },
  { name: 'practice detail: bad id', who: 'user', method: 'get', url: '/app/practices/not-an-id' },
  { name: 'admin login: missing password', who: 'anon', method: 'post', url: '/admin/auth/login', body: { email: 'x' } },
  { name: 'admin settings: nothing to update', who: 'admin', method: 'patch', url: '/admin/settings/profile', body: {} },
  { name: 'practice create: unknown type', who: 'admin', method: 'post', url: '/admin/practices', body: { type: 'yoga', title: 'x' } },
  { name: 'practice create: breathing rules', who: 'admin', method: 'post', url: '/admin/practices', body: { type: 'breathing', title: '', inhaleSec: 0, exhaleSec: '6', extra: 1 } },
  { name: 'practice list: bad status', who: 'admin', method: 'get', url: '/admin/practices?status=archived&page=0' },
  { name: 'practice edit: bad id', who: 'admin', method: 'patch', url: '/admin/practices/nope', body: { title: 'x' } },
  { name: 'bulk: empty ids', who: 'admin', method: 'post', url: '/admin/practices/bulk', body: { action: 'archive', ids: [] } },
  { name: 'category: too long, bad colour', who: 'admin', method: 'post', url: '/admin/categories', body: { name: longName, color: 'green' } },
];
