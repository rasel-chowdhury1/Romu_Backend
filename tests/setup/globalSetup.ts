import { MongoMemoryReplSet } from 'mongodb-memory-server';

// Single-node replica set so multi-document transactions work in tests.
export default async function globalSetup() {
  const replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: { version: '8.0.4' },
    // mongod can be slow to start on Windows (antivirus scans); default is 10 s.
    instanceOpts: [{ launchTimeout: 60_000 }],
  });

  (globalThis as unknown as { __MONGO_REPLSET__: MongoMemoryReplSet }).__MONGO_REPLSET__ = replSet;
  process.env.TEST_MONGO_URI = replSet.getUri();
}
