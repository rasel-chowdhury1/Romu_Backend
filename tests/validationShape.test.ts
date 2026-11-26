import fs from 'fs';
import path from 'path';
import request from 'supertest';
import { clearTestDb, connectTestDb, disconnectTestDb } from './helpers/db';
import { syncAllIndexes } from './helpers/models';
import { createVerifiedUser, PASSWORD } from './helpers/users';
import { studio } from './helpers/admins';
import { VALIDATION_CASES } from './validationShape.cases';
import app from '../src/app';
import { authServices } from '../src/app/modules/auth/auth.service';

// The apps parse these 400 bodies; they must not change when Zod does.
// Expected bodies live in fixtures/validation-responses.json. To record them
// after an intentional change: RECORD_VALIDATION=1 npx jest tests/validationShape.test.ts
const FIXTURE = path.join(__dirname, 'fixtures', 'validation-responses.json');
const RECORD = process.env.RECORD_VALIDATION === '1';

let tokens: { user: string; admin: string };

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
  await createVerifiedUser('natasha@example.com');
  const user = (await authServices.login({ email: 'natasha@example.com', password: PASSWORD })).accessToken;
  const admin = (await studio()).accessToken;
  tokens = { user, admin };
});
afterAll(async () => {
  await clearTestDb();
  await disconnectTestDb();
});

const send = (c: (typeof VALIDATION_CASES)[number]) => {
  let req = request(app)[c.method](`/api/v1${c.url}`);
  if (c.who !== 'anon') req = req.set('Authorization', `Bearer ${tokens[c.who]}`);
  return c.body === undefined ? req : req.send(c.body as object);
};

describe('validation error responses', () => {
  it('match the recorded bodies exactly', async () => {
    const actual: Record<string, { status: number; body: unknown }> = {};
    for (const c of VALIDATION_CASES) {
      const res = await send(c);
      actual[c.name] = { status: res.status, body: res.body };
    }

    if (RECORD) {
      fs.writeFileSync(FIXTURE, JSON.stringify(actual, null, 2) + '\n');
      return;
    }

    const expected = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
    for (const c of VALIDATION_CASES) {
      expect({ case: c.name, ...actual[c.name] }).toEqual({ case: c.name, ...expected[c.name] });
    }
  });
});
