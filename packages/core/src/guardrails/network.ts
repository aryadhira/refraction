import { allow, type Decision, type DecisionKind } from './decision';
import { hostMatches, hostMatchesAny, isAllowedHost, normalizeHost } from './hosts';
import type { Guardrails } from './resolve';

interface Provider {
  name: string;
  /** `*.suffix` or exact hosts. */
  hosts?: string[];
  /** For hosts that need a pattern (regional endpoints). */
  patterns?: RegExp[];
}

/**
 * Seed blocklist of payment, email, SMS and push providers (ADR-0009, ARCHITECTURE §2.3).
 * Every request to these hosts is aborted, whatever the method. Extend through new entries here;
 * users can exempt a host with `guardrails.network_allow`.
 */
export const BLOCKED_PROVIDERS: readonly Provider[] = [
  { name: 'Stripe', hosts: ['stripe.com', '*.stripe.com'] },
  { name: 'PayPal', hosts: ['paypal.com', '*.paypal.com'] },
  { name: 'Midtrans', hosts: ['midtrans.com', '*.midtrans.com'] },
  { name: 'Xendit', hosts: ['xendit.co', '*.xendit.co'] },
  { name: 'SendGrid', hosts: ['sendgrid.com', '*.sendgrid.com', 'sendgrid.net', '*.sendgrid.net'] },
  { name: 'Mailgun', hosts: ['mailgun.net', '*.mailgun.net', 'mailgun.com', '*.mailgun.com'] },
  { name: 'Postmark', hosts: ['postmarkapp.com', '*.postmarkapp.com'] },
  { name: 'Resend', hosts: ['resend.com', '*.resend.com'] },
  {
    name: 'AWS SES',
    patterns: [
      /^email(-fips)?\.[a-z0-9-]+\.amazonaws\.com$/,
      /^email-smtp\.[a-z0-9-]+\.amazonaws\.com$/,
    ],
  },
  { name: 'Twilio', hosts: ['twilio.com', '*.twilio.com'] },
  { name: 'Vonage', hosts: ['vonage.com', '*.vonage.com', 'nexmo.com', '*.nexmo.com'] },
  { name: 'Firebase Cloud Messaging', hosts: ['fcm.googleapis.com'] },
  { name: 'OneSignal', hosts: ['onesignal.com', '*.onesignal.com'] },
];

export function blockedProvider(host: string): string | undefined {
  const h = normalizeHost(host);
  for (const p of BLOCKED_PROVIDERS) {
    if (p.hosts?.some((pattern) => hostMatches(h, pattern))) return p.name;
    if (p.patterns?.some((re) => re.test(h))) return p.name;
  }
  return undefined;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Path segments that mean "this does something destructive or costs money". A segment matches when
 * it equals a word or starts with it followed by a separator, so `/admin/delete-all` and
 * `/invoices/5/delete` match but `/payments-report` does not unless "payments" is listed.
 */
const RISKY_PATH = new RegExp(
  [
    // verbs may continue with a separator: /delete-all, /remove_item, /pay-now
    '(?:^|/)(?:delete|destroy|remove|purge|pay|checkout|purchase|transfer|withdraw|unsubscribe)(?=$|[/\\-_.?#])',
    // "payment(s)" only as a whole segment, so /payments-report and /payments.csv-style reads pass
    '(?:^|/)payments?(?=$|[/?#])',
  ].join('|'),
  'i',
);

export const isRiskyPath = (pathname: string): boolean => RISKY_PATH.test(pathname);

export interface RequestInfo {
  url: string;
  method: string;
  /** True for navigations of a frame (the document itself), as opposed to subresources. */
  isNavigation?: boolean;
}

/**
 * Layers 1 to 3 at the network level, for any request the page makes.
 *
 *  1. Blocklisted provider hosts: blocked for every method (layer 2).
 *  2. Other hosts that aren't allowed: a navigation is blocked (layer 1); anything that is not
 *     GET, HEAD or OPTIONS is blocked (layer 2), so an unknown webhook can't be reached. GETs pass
 *     so fonts and CDNs keep working.
 *  3. Risky HTTP, on any host: DELETE, or a non-GET to a risky path (layer 3).
 */
export interface RequestOptions {
  /**
   * The current step is one the user approved: lift the risky-HTTP rule (layer 3) only. Hosts and
   * providers (layers 1 and 2) are never lifted by a step approval.
   */
  allowRiskyHttp?: boolean;
}

export function decideRequest(
  req: RequestInfo,
  g: Guardrails,
  opts: RequestOptions = {},
): Decision {
  const kind: DecisionKind = req.isNavigation ? 'navigation' : 'request';
  let url: URL;
  try {
    url = new URL(req.url);
  } catch {
    return allow(kind, 2, req.url);
  }
  const scheme = url.protocol.replace(':', '');
  if (!['http', 'https', 'ws', 'wss'].includes(scheme)) return allow(kind, 2, req.url);

  const method = req.method.toUpperCase();
  const target = `${method} ${url.origin}${url.pathname}`;
  const host = url.hostname;
  const exempt = hostMatchesAny(host, g.networkAllow);

  if (!exempt) {
    const provider = blockedProvider(host);
    if (provider) {
      return {
        layer: 2,
        kind,
        outcome: 'blocked',
        target,
        reason: `${provider} (payment, email, SMS or push provider) is blocked`,
      };
    }
    if (!isAllowedHost(host, g)) {
      if (req.isNavigation) {
        return {
          layer: 1,
          kind,
          outcome: 'blocked',
          target,
          reason: `navigation to "${normalizeHost(host)}", which is not an allowed host`,
        };
      }
      if (!SAFE_METHODS.has(method)) {
        return {
          layer: 2,
          kind,
          outcome: 'blocked',
          target,
          reason: `${method} request to "${normalizeHost(host)}", which is not an allowed host`,
        };
      }
    }
  }

  if (
    !opts.allowRiskyHttp &&
    (method === 'DELETE' || (!SAFE_METHODS.has(method) && isRiskyPath(url.pathname)))
  ) {
    return {
      layer: 3,
      kind,
      outcome: 'blocked',
      target,
      reason: method === 'DELETE' ? 'DELETE requests are risky' : 'the path looks destructive',
    };
  }
  return allow(kind, 2, target);
}
