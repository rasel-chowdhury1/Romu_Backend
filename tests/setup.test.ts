import mongoose from 'mongoose';
import { connectTestDb, disconnectTestDb } from './helpers/db';

describe('test database', () => {
  beforeAll(connectTestDb);
  afterAll(disconnectTestDb);

  it('runs as a replica set, so transactions commit', async () => {
    const coll = mongoose.connection.collection('tx_check');
    await coll.insertOne({ _id: 'seed' } as never);

    await mongoose.connection.transaction(async (session) => {
      await coll.insertOne({ _id: 'a' } as never, { session });
      await coll.insertOne({ _id: 'b' } as never, { session });
    });

    expect(await coll.countDocuments()).toBe(3);
  });

  it('rolls back every write when a transaction fails', async () => {
    const coll = mongoose.connection.collection('tx_rollback');

    await expect(
      mongoose.connection.transaction(async (session) => {
        await coll.insertOne({ _id: 'x' } as never, { session });
        throw new Error('abort');
      }),
    ).rejects.toThrow('abort');

    expect(await coll.countDocuments()).toBe(0);
  });
});
