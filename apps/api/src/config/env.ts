import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { z } from 'zod';

// Load .env from the app working directory when present. Existing process
// environment variables always take precedence over values in the file.
const envFile = resolve(process.cwd(), '.env');
if (existsSync(envFile)) {
  loadEnvFile(envFile);
}

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().trim().min(1).default('0.0.0.0'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    MONGODB_URI: z
      .string()
      .trim()
      .min(1, 'MONGODB_URI is required')
      .refine(
        (value) => value.startsWith('mongodb://') || value.startsWith('mongodb+srv://'),
        'must start with mongodb:// or mongodb+srv://',
      ),
    MONGODB_DB_NAME: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{1,63}$/, 'must be 1-63 characters of letters, digits, _ or -')
      .default('rail_ticket_bd'),
    MONGODB_MAX_POOL_SIZE: z.coerce.number().int().min(1).max(100).default(10),
    MONGODB_MIN_POOL_SIZE: z.coerce.number().int().min(0).max(100).default(0),
    MONGODB_SERVER_SELECTION_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(5000),
  })
  .superRefine((value, ctx) => {
    if (value.MONGODB_MIN_POOL_SIZE > value.MONGODB_MAX_POOL_SIZE) {
      ctx.addIssue({
        code: 'custom',
        path: ['MONGODB_MIN_POOL_SIZE'],
        message: 'must be less than or equal to MONGODB_MAX_POOL_SIZE',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');
}

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error(`Invalid environment configuration:\n${formatIssues(parsed.error)}`);
  process.exit(1);
}

export const env: Env = parsed.data;
