import { allow, type Decision } from './decision';
import { isAllowedHost, normalizeHost } from './hosts';
import { isRiskyPath } from './network';
import type { Guardrails } from './resolve';

/**
 * What the browser reports about the element an action targets. Built in the page from the DOM
 * (never from an aria snapshot, which would invalidate refs), plus the normalized locator code,
 * which already carries the role and accessible name.
 */
export interface ElementDescriptor {
  tag: string;
  role?: string;
  /** For `input`: its type (`submit`, `button`, `text`, …). */
  type?: string;
  text?: string;
  ariaLabel?: string;
  title?: string;
  value?: string;
  name?: string;
  id?: string;
  /** Normalized Playwright locator code. */
  locator?: string;
  /** Absolute `href` for links. */
  href?: string;
  /** True when activating the element submits a form. */
  isSubmit?: boolean;
  /** Absolute action URL of the form the element submits or belongs to. */
  formAction?: string;
  /** For text fields: the form that Enter would submit. */
  form?: { action?: string; submitLabel?: string };
}

export type GuardrailMode = 'record' | 'explore' | 'run';

export interface ActionContext {
  action: string;
  /** For `press`. */
  key?: string;
  mode: GuardrailMode;
  /** The user approved this risky step (record and run only). */
  stepApproved?: boolean;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Split camelCase and separators so ids like `btnDeleteAll` or `purge-btn` read as words. */
export function toWords(raw: string): string {
  return raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-./:]+/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const keywordRegexCache = new Map<string, RegExp>();

function keywordRegex(keyword: string): RegExp {
  let re = keywordRegexCache.get(keyword);
  if (!re) {
    const words = toWords(keyword).split(' ');
    const last = words.pop() ?? '';
    // Plural and past forms, plus "-ing" for words ending in "e" (remove → removing).
    const forms = `${esc(last)}(?:s|es|d|ed|ing)?${last.endsWith('e') ? `|${esc(last.slice(0, -1))}ing` : ''}`;
    const head = words.map(esc).join(' ');
    re = new RegExp(`(?<![a-z0-9])${head ? `${head} ` : ''}(?:${forms})(?![a-z0-9])`);
    keywordRegexCache.set(keyword, re);
  }
  return re;
}

/** Whole-word match, so "Payments" and "Sender" don't trip "pay" and "send". */
export function matchesKeyword(text: string, keyword: string): boolean {
  return keywordRegex(toWords(keyword)).test(toWords(text));
}

export function findKeyword(texts: Array<string | undefined>, keywords: readonly string[]) {
  for (const raw of texts) {
    if (!raw) continue;
    for (const k of keywords) if (matchesKeyword(raw, k)) return { keyword: k, in: raw };
  }
  return undefined;
}

const pathOf = (url: string | undefined): string | undefined => {
  if (!url) return undefined;
  try {
    return new URL(url).pathname;
  } catch {
    return url.split(/[?#]/)[0];
  }
};

const FIELD_INPUT_TYPES = new Set([
  'text',
  'email',
  'password',
  'search',
  'tel',
  'url',
  'number',
  'checkbox',
  'radio',
  'range',
  'date',
  'datetime-local',
  'time',
  'month',
  'week',
  'color',
  'file',
]);

/**
 * How an element is named in decisions and in approvals: `button "Delete order 7"`. A risky action
 * the user approved is remembered by this text, so record mode and run mode must agree on it.
 */
export const describeTarget = (el: ElementDescriptor): string =>
  `${el.role ?? el.tag}${el.text ? ` "${el.text.slice(0, 60)}"` : el.ariaLabel ? ` "${el.ariaLabel}"` : ''}`;

/**
 * Layer 3 for one action on one element (ARCHITECTURE §2.3, scope in ADR-0020).
 *
 *  - links are checked only against risky URL paths (and the host), so a "Payments" nav link passes
 *  - buttons, submit and button inputs, and anything that submits a form are checked against the
 *    risky keywords, and the form action path
 *  - pressing Enter in a field is judged as submitting that field's form
 *  - fill, select, check and uncheck are not risky
 *
 * A risky action is `needs_approval` in record and run mode, unless the user approved the step,
 * and `skipped` in explore mode (never performed).
 */
export function assessAction(el: ElementDescriptor, ctx: ActionContext, g: Guardrails): Decision {
  const target = describeTarget(el);
  const reasons: string[] = [];

  const isLink = el.tag === 'a' && !!el.href && el.role !== 'button';
  const isKeyboardSubmit = ctx.action === 'press' && /^(enter|return)$/i.test(ctx.key ?? '');

  if (ctx.action === 'click' && isLink) {
    const host = (() => {
      try {
        return new URL(el.href ?? '').hostname;
      } catch {
        return undefined;
      }
    })();
    if (host && !isAllowedHost(host, g)) {
      return {
        layer: 1,
        kind: 'action',
        outcome: 'blocked',
        target,
        reason: `the link leads to "${normalizeHost(host)}", which is not an allowed host`,
      };
    }
    const path = pathOf(el.href);
    if (path && isRiskyPath(path)) reasons.push(`link path "${path}" looks destructive`);
  } else if (ctx.action === 'click') {
    const isField =
      el.tag === 'textarea' ||
      el.tag === 'select' ||
      (el.tag === 'input' && FIELD_INPUT_TYPES.has((el.type ?? 'text').toLowerCase()));
    if (!isField) {
      const hit = findKeyword(
        [el.text, el.ariaLabel, el.title, el.value, el.name, el.id, el.locator],
        g.keywords,
      );
      if (hit)
        reasons.push(`it matches the risky word "${hit.keyword}" ("${hit.in.slice(0, 60)}")`);
      if (el.isSubmit) {
        const path = pathOf(el.formAction);
        if (path && isRiskyPath(path)) reasons.push(`it submits a form to "${path}"`);
      }
    }
  } else if (isKeyboardSubmit && el.form) {
    const hit = findKeyword([el.form.submitLabel], g.keywords);
    if (hit)
      reasons.push(`Enter submits a form whose button matches the risky word "${hit.keyword}"`);
    const path = pathOf(el.form.action);
    if (path && isRiskyPath(path)) reasons.push(`Enter submits a form to "${path}"`);
  }

  if (reasons.length === 0) return allow('action', 3, target);
  const reason = reasons.join('; ');
  if (ctx.stepApproved && ctx.mode !== 'explore') {
    return {
      layer: 3,
      kind: 'action',
      outcome: 'allowed',
      target,
      reason: `approved by the user: ${reason}`,
      approvedRisk: true,
    };
  }
  if (ctx.mode === 'explore') {
    return {
      layer: 3,
      kind: 'action',
      outcome: 'skipped',
      target,
      reason: `risky element found, skipped: ${reason}`,
    };
  }
  return { layer: 3, kind: 'action', outcome: 'needs_approval', target, reason };
}
