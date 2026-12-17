import dotenv from 'dotenv';

// Loaded here, not in index.ts: ES imports are hoisted, so any module reading
// process.env at load time would otherwise see an empty environment.
dotenv.config();

const mode = process.env.MODE === 'live' ? 'live' : 'local';
const strict = mode === 'live' || process.env.NODE_ENV === 'production';

/** MODE picks the LOCAL_/LIVE_ variant; the bare name is the fallback. */
function read(name: string): string | undefined {
  return process.env[`${mode.toUpperCase()}_${name}`] || process.env[name];
}

function required(name: string, devFallback: string): string {
  const value = read(name);
  if (value) return value;
  if (strict) {
    throw new Error(`Missing required environment variable ${mode.toUpperCase()}_${name} (or ${name}).`);
  }
  console.warn(`⚠  ${name} is not set — falling back to a development-only default`);
  return devFallback;
}

/** Each variable may hold a comma-separated list, and trailing slashes are tolerated. */
function allowedOrigins(): string[] {
  const list = [read('CLIENT_CRM_URL'), read('CLIENT_STUDENT_URL'), read('CLIENT_PARTNER_URL'), read('CLIENT_AGENT_URL')]
    .flatMap((value) => (value ?? '').split(','))
    .map((value) => value.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (strict && list.length === 0) {
    throw new Error('CLIENT_CRM_URL and CLIENT_STUDENT_URL are both unset — every browser request would be blocked by CORS.');
  }
  return [...new Set(list)];
}

export const env = {
  mode,
  port: Number(process.env.PORT) || 5000,
  mongoUri: required('MONGODB_URI', 'mongodb://localhost:27017/studycrm'),
  jwtSecret: required('JWT_SECRET', 'dev-only-insecure-secret'),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  allowedOrigins: allowedOrigins(),
  /** The staff CRM address: email logo and links back to the CRM. */
  crmUrl: (read('CLIENT_CRM_URL') ?? 'http://localhost:3000').split(',')[0].trim().replace(/\/+$/, ''),
  /** The student portal address, for links in emails and the walk-in QR. */
  portalUrl: (read('CLIENT_STUDENT_URL') ?? 'http://localhost:3001').split(',')[0].trim().replace(/\/+$/, ''),
  /** The university partner portal address, for links in partner emails. */
  partnerUrl: (read('CLIENT_PARTNER_URL') ?? 'http://localhost:3003').split(',')[0].trim().replace(/\/+$/, ''),
  /** The agent portal address, for links in agent emails and the QR on a signed agent document. */
  agentUrl: (read('CLIENT_AGENT_URL') ?? (mode === 'live' ? '' : 'http://localhost:3004')).split(',')[0].trim().replace(/\/+$/, ''),
  mail: {
    /** sandbox = written to backend/outbox and the console, nobody is emailed. resend (HTTP API) or smtp = real sending. */
    provider: (['smtp', 'resend'].includes(process.env.MAIL_PROVIDER ?? '') ? process.env.MAIL_PROVIDER : 'sandbox') as 'smtp' | 'resend' | 'sandbox',
    resendKey: process.env.RESEND_API_KEY,
    from: (process.env.MAIL_FROM || 'Vernyr <service@vernyr.com>').replace(/La Europa( Education)?/, 'Vernyr'),
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 587,
    secure: process.env.SMTP_SECURE === '1' || Number(process.env.SMTP_PORT) === 465,
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
    /** Staging safety: every email goes to this one address instead. */
    redirectTo: process.env.MAIL_REDIRECT_TO || undefined,
  },
  cloudinary: {
    url: process.env.CLOUDINARY_URL,
    cloudName: process.env.CLOUDINARY_CLOUD_NAME,
    apiKey: process.env.CLOUDINARY_API_KEY,
    apiSecret: process.env.CLOUDINARY_API_SECRET,
    folder: process.env.CLOUDINARY_FOLDER || 'la-europa-docs',
  },
};
