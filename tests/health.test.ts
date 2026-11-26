import request from 'supertest';
import { connectTestDb, disconnectTestDb } from './helpers/db';
import app from '../src/app';

describe('GET /health', () => {
  it('is public and reports only whether MongoDB is reachable', async () => {
    await request(app).get('/health').expect(503, { status: 'unavailable' });

    await connectTestDb();
    await request(app).get('/health').expect(200, { status: 'ok' });
    await disconnectTestDb();
  });
});
