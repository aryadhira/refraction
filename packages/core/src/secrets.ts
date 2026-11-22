import { z } from 'zod';

export const SecretFieldSchema = z.enum(['username', 'password']);
export type SecretField = z.infer<typeof SecretFieldSchema>;

const PLACEHOLDER = /^\{\{\s*persona\.(username|password)\s*\}\}$/;

/** Returns the secret field if `value` is a `{{persona.<field>}}` placeholder, else null. */
export function parseSecretPlaceholder(value: string): SecretField | null {
  const match = PLACEHOLDER.exec(value);
  return match ? (match[1] as SecretField) : null;
}

/** Env var holding a persona's secret, e.g. REFRACTION_ADMIN_PASSWORD (ADR-0018). */
export function secretEnvName(persona: string, field: SecretField): string {
  return `REFRACTION_${persona.toUpperCase()}_${field.toUpperCase()}`;
}

export class MissingSecretError extends Error {
  constructor(readonly envName: string) {
    super(`Missing secret: set ${envName} in .env.refraction or the environment`);
    this.name = 'MissingSecretError';
  }
}

/** Resolve a secret at action time. The value is used, never stored. */
export function resolveSecret(
  persona: string,
  field: SecretField,
  env: Record<string, string | undefined> = process.env,
): string {
  const name = secretEnvName(persona, field);
  const value = env[name];
  if (value === undefined || value === '') throw new MissingSecretError(name);
  return value;
}
