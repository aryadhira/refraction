import {
  type Config,
  type ExploreConfig,
  ExploreConfigSchema,
  GuardrailsConfigSchema,
} from '../config';

/** Hosts allowed without any configuration (ARCHITECTURE §2.3, layer 1). */
export const DEFAULT_ALLOWED_HOSTS = [
  'localhost',
  '127.0.0.1',
  '::1',
  '*.localhost',
  '*.local',
  '*.test',
] as const;

/**
 * Words that make a button, submit control or form risky. English and Indonesian in v1.
 * Matched as whole words (with simple plural and "-ing" forms), see `matchesKeyword`.
 */
export const DEFAULT_RISKY_KEYWORDS = [
  // English
  'delete',
  'remove',
  'destroy',
  'drop',
  'purge',
  'deactivate',
  'close account',
  'cancel subscription',
  'unsubscribe',
  'pay',
  'checkout',
  'purchase',
  'buy',
  'place order',
  'transfer',
  'withdraw',
  'send',
  'invite',
  'publish',
  'reset all',
  // Indonesian
  'hapus',
  'bayar',
  'beli',
  'kirim',
  'undang',
  'terbitkan',
  'nonaktifkan',
  'tutup akun',
  'batalkan langganan',
  'berhenti berlangganan',
  'tarik dana',
] as const;

/** Guardrails resolved from a project's config. Engine functions take this, never raw config. */
export interface Guardrails {
  /** Host patterns: exact (`localhost`) or `*.suffix`. Defaults plus `guardrails.allowed_hosts`. */
  allowedHosts: string[];
  /** Hosts exempt from the network rules (`guardrails.network_allow`). */
  networkAllow: string[];
  /** Risky keywords, lower case. Defaults plus `guardrails.extra_risky_keywords`. */
  keywords: string[];
  /** Hosts the user added on top of the defaults (used for warnings). */
  addedHosts: string[];
  explore: ExploreConfig;
}

const norm = (s: string) => s.trim().toLowerCase();

export function resolveGuardrails(config: Pick<Config, 'guardrails' | 'explore'>): Guardrails {
  const added = config.guardrails.allowed_hosts.map(norm);
  return {
    allowedHosts: [...new Set([...DEFAULT_ALLOWED_HOSTS, ...added])],
    networkAllow: config.guardrails.network_allow.map(norm),
    keywords: [
      ...new Set([...DEFAULT_RISKY_KEYWORDS, ...config.guardrails.extra_risky_keywords.map(norm)]),
    ],
    addedHosts: added,
    explore: config.explore,
  };
}

/** Guardrails with no user configuration: the built-in defaults. Handy in tests. */
export function defaultGuardrails(): Guardrails {
  return resolveGuardrails({
    guardrails: GuardrailsConfigSchema.parse({}),
    explore: ExploreConfigSchema.parse({}),
  });
}
