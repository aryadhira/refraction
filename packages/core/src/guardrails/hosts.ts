import { type Decision, GuardrailBlockedError } from './decision';
import type { Guardrails } from './resolve';

/** Lower case, no brackets (IPv6) and no trailing dot. */
export function normalizeHost(host: string): string {
  return host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
}

/** `*.suffix` matches any subdomain of suffix (not suffix itself); anything else is exact. */
export function hostMatches(host: string, pattern: string): boolean {
  const h = normalizeHost(host);
  const p = normalizeHost(pattern);
  if (p.startsWith('*.')) return h.endsWith(p.slice(1)) && h.length > p.length - 1;
  return h === p;
}

export const hostMatchesAny = (host: string, patterns: readonly string[]): boolean =>
  patterns.some((p) => hostMatches(host, p));

export const isAllowedHost = (host: string, g: Guardrails): boolean =>
  hostMatchesAny(host, g.allowedHosts);

/** Hosts that are plainly local or private are not worth a warning. */
function looksLikeProduction(host: string): boolean {
  const h = normalizeHost(host);
  if (!h.includes('.') && !h.includes(':')) return false;
  if (/^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)) return false;
  if (/\.(internal|lan|local|test|localhost|home\.arpa)$/.test(h)) return false;
  return true;
}

/** Warnings for hosts the user added that look like a real, public site. */
export function guardrailWarnings(g: Guardrails): string[] {
  return g.addedHosts
    .filter(looksLikeProduction)
    .map(
      (h) =>
        `guardrails.allowed_hosts contains "${h}", which looks like a public site. Refraction must only run against a dev or test environment.`,
    );
}

/** Layer 1 for the configured `base_url`. Throws GuardrailBlockedError when it isn't allowed. */
export function assertBaseUrlAllowed(baseUrl: string, g: Guardrails): void {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error(`base_url "${baseUrl}" is not a valid URL`);
  }
  const blocked = (reason: string): Decision => ({
    layer: 1,
    kind: 'navigation',
    outcome: 'blocked',
    target: baseUrl,
    reason,
  });
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new GuardrailBlockedError(blocked('base_url must be http or https'));
  }
  if (!isAllowedHost(url.hostname, g)) {
    throw new GuardrailBlockedError(
      blocked(
        `host "${normalizeHost(url.hostname)}" is not an allowed host (allowed: ${g.allowedHosts.join(', ')}). Add it to guardrails.allowed_hosts only if it is a dev or test environment`,
      ),
    );
  }
}
