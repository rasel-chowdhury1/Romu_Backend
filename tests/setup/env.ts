// Runs before each test file, before any app module is imported, so
// src/app/config reads these instead of the developer's .env values
// (dotenv never overrides variables that are already set).
process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'test-access-secret';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
process.env.JWT_ACCESS_EXPIRES_IN = '1h';
process.env.JWT_REFRESH_EXPIRES_IN = '7d';
process.env.OTP_TOKEN_EXPIRE_TIME = '20m';
process.env.OTP_EXPIRE_TIME = '10';
process.env.BCRYPT_SALT_ROUNDS = '4';
process.env.PROJECT_NAME = 'Romù';
process.env.ADMIN_EMAIL = 'owner@romu.test';
process.env.ADMIN_PASSWORD = 'owner-pass-123';
