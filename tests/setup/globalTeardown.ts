import { MongoMemoryReplSet } from 'mongodb-memory-server';

export default async function globalTeardown() {
  const replSet = (globalThis as unknown as { __MONGO_REPLSET__?: MongoMemoryReplSet }).__MONGO_REPLSET__;
  await replSet?.stop({ doCleanup: true, force: true });
}
