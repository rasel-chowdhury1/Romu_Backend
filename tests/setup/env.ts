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
process.env.OTP_TOKEN_EXPIRE_TIME = '20m';
process.env.OTP_EXPIRE_TIME = '10';
process.env.BCRYPT_SALT_ROUNDS = '4';
process.env.PROJECT_NAME = 'Romù';
process.env.ADMIN_EMAIL = 'owner@romu.test';
process.env.ADMIN_PASSWORD = 'owner-pass-123';
process.env.APPLE_CLIENT_IDS = 'app.romu.ios';
process.env.GOOGLE_CLIENT_IDS = 'romu-android.apps.googleusercontent.com';
