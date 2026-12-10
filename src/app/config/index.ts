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

// Media storage (see src/app/storage). `local` is for dev and tests only:
// it serves everything, including private/, without signatures.
const storage = {
  driver: (process.env.STORAGE_DRIVER || 'local') as 'local' | 's3',
  uploadDir: path.resolve(process.env.UPLOAD_DIR || path.join(process.cwd(), 'public', 'uploads')),
  s3: {
    bucket: process.env.S3_BUCKET,
    region: process.env.S3_REGION || 'eu-central-1',
    accessKeyId: process.env.S3_ACCESS_KEY_ID,
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
    // R2 / MinIO; uses path-style URLs when set
    endpoint: process.env.S3_ENDPOINT || undefined,
  },
  // Base URL for public/ keys: the bucket or CloudFront domain
  publicMediaBaseUrl: process.env.PUBLIC_MEDIA_BASE_URL,
};

// Used when the env key is unset or empty (an empty value used to reach
// jwt.sign and fail signup / password reset with a 500).
export const DEFAULT_OTP_TOKEN_EXPIRY = '20m'; // signup / reset step tokens
export const DEFAULT_OTP_EXPIRE_MINUTES = '10'; // the 6-digit codes

// In-app purchases (docs/BILLING.md). A PEM key may arrive with literal
// backslash-n sequences from an env file.
const multiline = (value?: string) => value?.replace(/\\n/g, '\n');

const billing = {
  apple: {
    bundleId: process.env.APPLE_BUNDLE_ID,
    // Numeric App Store app id; required to verify production transactions
    appAppleId: process.env.APPLE_APP_APPLE_ID ? Number(process.env.APPLE_APP_APPLE_ID) : undefined,
    issuerId: process.env.APPLE_ISSUER_ID,
    keyId: process.env.APPLE_KEY_ID,
    privateKey: multiline(process.env.APPLE_PRIVATE_KEY),
    // production (also accepts App Review's sandbox purchases) | sandbox
    environment: (process.env.APPLE_ENVIRONMENT === 'sandbox' ? 'sandbox' : 'production') as 'sandbox' | 'production',
  },
  google: {
    packageName: process.env.GOOGLE_PACKAGE_NAME,
    serviceAccountJson: process.env.GOOGLE_SERVICE_ACCOUNT_JSON,
    // Pub/Sub push: the audience set on the subscription, and the service
    // account Pub/Sub signs its OIDC tokens as
    pubsubAudience: process.env.GOOGLE_PUBSUB_AUDIENCE,
    pubsubServiceAccount: process.env.GOOGLE_PUBSUB_SERVICE_ACCOUNT,
  },
  // Estimated store commission (Small Business Program rate); real payouts
  // come from the stores' financial reports.
  storeFeeRate: process.env.STORE_FEE_RATE ? Number(process.env.STORE_FEE_RATE) : 0.15,
};

export default {
  billing,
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
  // Content Studio (admin) tokens: their own secret, never the app one
  jwt_admin_access_secret: process.env.JWT_ADMIN_ACCESS_SECRET,
  admin_session_hours: Number(process.env.ADMIN_SESSION_HOURS) || 12,
  admin_keep_signed_in_days: Number(process.env.ADMIN_KEEP_SIGNED_IN_DAYS) || 30,
  // Browser origins allowed to call the API with cookies (the Content Studio)
  cors_origins: list(process.env.CORS_ORIGINS),
  // Content Studio base URL, for password-reset links
  studio_url: process.env.STUDIO_URL,
  // Offline geo-IP for the admin "last sign-in from <city>" (~150 MB RAM once loaded)
  geoip_enabled: process.env.GEOIP_ENABLED !== 'false',
  admin_email: process.env.ADMIN_EMAIL,
  admin_password: process.env.ADMIN_PASSWORD,
  nodemailer_host_email: process.env.NODEMAILER_HOST_EMAIL,
  nodemailer_host_pass: process.env.NODEMAILER_HOST_PASS,
  contact_email: process.env.CONTACT_EMAIL,
  otp_expire_time: process.env.OTP_EXPIRE_TIME || DEFAULT_OTP_EXPIRE_MINUTES,
  otp_token_expire_time: process.env.OTP_TOKEN_EXPIRE_TIME || DEFAULT_OTP_TOKEN_EXPIRY,
  storage,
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
  // ffprobe binary for reading uploaded audio. Production: a patched system
  // ffprobe (the Docker image sets /usr/bin/ffprobe). Unset: the
  // ffprobe-static dev dependency (local dev and tests).
  ffprobe_path: process.env.FFPROBE_PATH,
  // Max meditation audio upload (MB)
  audio_max_upload_mb: Number(process.env.AUDIO_MAX_UPLOAD_MB) || 200,
  // Comma-separated resolvers; unset = the OS resolver
  dns_servers: list(process.env.DNS_SERVERS),
  // false in containers: log to stdout only
  log_to_file: process.env.LOG_TO_FILE !== 'false',
  monitor_username: process.env.MONITOR_USERNAME,
  monitor_password: process.env.MONITOR_PASSWORD,
};
