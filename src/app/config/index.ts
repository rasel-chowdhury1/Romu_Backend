import dotenv from 'dotenv';
import path from 'path';
dotenv.config({ path: path.join((process.cwd(), '.env')) });

const list = (value?: string) =>
  (value || '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);

// TRUST_PROXY → Express `trust proxy`: "true"/"false", a hop count ("1"), or
// addresses/subnets ("loopback, 10.0.0.0/8"). Unset = Express default (off).
export const parseTrustProxy = (value?: string): boolean | number | string | undefined => {
  const v = value?.trim();
  if (!v) return undefined;
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^\d+$/.test(v)) return Number(v);
  return v;
};

const aws = {
  accessKeyId: process.env.S3_BUCKET_ACCESS_KEY,
  secretAccessKey: process.env.S3_BUCKET_SECRET_ACCESS_KEY,
  region: process.env.AWS_REGION,
  bucket: process.env.AWS_BUCKET_NAME,
};

export default {
  project_name: process.env.PROJECT_NAME || 'Romù',
  timezone: process.env.APP_TIMEZONE,
  NODE_ENV: process.env.NODE_ENV,
  port: process.env.PORT,
  ip: process.env.IP,
  database_url: process.env.DATABASE_URL,
  server_url: process.env.SERVER_URL,
  client_Url: process.env.CLIENT_URL,
  bcrypt_salt_rounds: process.env.BCRYPT_SALT_ROUNDS,
  jwt_access_secret: process.env.JWT_ACCESS_SECRET,
  // Defaults to 15m; refresh tokens are opaque and stored in auth_sessions.
  jwt_access_expires_in: process.env.JWT_ACCESS_EXPIRES_IN,
  admin_email: process.env.ADMIN_EMAIL,
  admin_password: process.env.ADMIN_PASSWORD,
  nodemailer_host_email: process.env.NODEMAILER_HOST_EMAIL,
  nodemailer_host_pass: process.env.NODEMAILER_HOST_PASS,
  contact_email: process.env.CONTACT_EMAIL,
  otp_expire_time: process.env.OTP_EXPIRE_TIME,
  otp_token_expire_time: process.env.OTP_TOKEN_EXPIRE_TIME,
  aws,
  logo_url: process.env.LOGO_URL,
  backend_url: process.env.BACKEND_URL,
  frontend_url: process.env.FRONTEND_URL,
  trust_proxy: parseTrustProxy(process.env.TRUST_PROXY),
  // Accepted `aud` values for Apple / Google identity tokens
  apple_client_ids: list(process.env.APPLE_CLIENT_IDS),
  google_client_ids: list(process.env.GOOGLE_CLIENT_IDS),
  // Apple sign-in must include a nonce when true
  apple_require_nonce: process.env.APPLE_REQUIRE_NONCE === 'true',
  // Premium gating (SPEC §10 "free vs premium" is open); off unless "true"
  enforce_premium: process.env.ENFORCE_PREMIUM === 'true',
  monitor_username: process.env.MONITOR_USERNAME,
  monitor_password: process.env.MONITOR_PASSWORD,
};
