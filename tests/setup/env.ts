// Runs before each test file, before any app module is imported, so
// src/app/config reads these instead of the developer's .env values
// (dotenv never overrides variables that are already set).
process.env.NODE_ENV = 'test';
// Local storage driver writes here, never into the repo.
process.env.STORAGE_DRIVER = 'local';
// eslint-disable-next-line @typescript-eslint/no-require-imports
process.env.UPLOAD_DIR = require('path').join(require('os').tmpdir(), 'romu-test-uploads');
process.env.JWT_ACCESS_SECRET = 'test-access-secret';
process.env.JWT_ACCESS_EXPIRES_IN = '15m';
process.env.JWT_ADMIN_ACCESS_SECRET = 'test-admin-access-secret';
process.env.STUDIO_URL = 'https://studio.romu.test';
// geoip-lite loads ~150 MB; tests mock utils/geoip where they need a city.
process.env.GEOIP_ENABLED = 'false';
process.env.OTP_TOKEN_EXPIRE_TIME = '20m';
process.env.OTP_EXPIRE_TIME = '10';
process.env.BCRYPT_SALT_ROUNDS = '4';
process.env.PROJECT_NAME = 'Romù';
process.env.ADMIN_EMAIL = 'owner@romu.test';
process.env.ADMIN_PASSWORD = 'owner-pass-123';
process.env.APPLE_CLIENT_IDS = 'app.romu.ios';
process.env.GOOGLE_CLIENT_IDS = 'romu-android.apps.googleusercontent.com';
// Small limit so the oversized-audio test doesn't need a 200 MB file.
process.env.AUDIO_MAX_UPLOAD_MB = '1';
// Billing: fake store identities (store clients are mocked in billing tests).
process.env.APPLE_BUNDLE_ID = 'app.romu.ios';
process.env.APPLE_APP_APPLE_ID = '1234567890';
process.env.APPLE_ENVIRONMENT = 'production';
process.env.GOOGLE_PACKAGE_NAME = 'app.romu.android';
process.env.GOOGLE_PUBSUB_AUDIENCE = 'https://api.romu.test/api/v1/webhooks/google';
process.env.GOOGLE_PUBSUB_SERVICE_ACCOUNT = 'rtdn-push@romu-test.iam.gserviceaccount.com';
process.env.STORE_FEE_RATE = '0.15';
