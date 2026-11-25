/// <reference lib="dom" />
// DOM types are needed for the function evaluated inside the page (describeInPage).
import type {
  Decision,
  DecisionOutcome,
  ElementDescriptor,
  GuardrailDecision,
} from '@refraction/core';
import type { Locator } from 'playwright';

/**
 * Describe the element an action targets, for the layer 3 action filter. This runs in the page
 * through `locator.evaluate`, never through an aria snapshot: any aria snapshot invalidates the
 * agent's refs (ADR-0019). Typed values are never read, so a password can't leak into a log.
 */
function describeInPage(el: Element): Omit<ElementDescriptor, 'locator'> {
  const tag = el.tagName.toLowerCase();
  const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
  const labelledBy = (el.getAttribute('aria-labelledby') ?? '')
    .split(/\s+/)
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');
  const type =
    tag === 'input' || tag === 'button' ? (el as HTMLInputElement).type?.toLowerCase() : undefined;
  const buttonLikeInput =
    tag === 'input' && ['submit', 'button', 'image', 'reset'].includes(type ?? '');
  const form = (el as HTMLButtonElement).form ?? el.closest('form');
  // Resolve the action from attributes: a form field named "action" would shadow `form.action`.
  const actionOf = (f: HTMLFormElement | null, own?: string | null) => {
    const raw = own ?? f?.getAttribute('action');
    try {
      return new URL(raw ?? '', document.baseURI).href;
    } catch {
      return raw ?? undefined;
    }
  };
  const isSubmit =
    !!form &&
    ((tag === 'button' && type === 'submit') ||
      (tag === 'input' && (type === 'submit' || type === 'image')));

  const submitControl = form?.querySelector(
    'button:not([type]), button[type=submit], input[type=submit], input[type=image]',
  );
  const submitLabel = submitControl
    ? clean(
        submitControl.textContent ||
          (submitControl as HTMLInputElement).value ||
          submitControl.getAttribute('aria-label'),
      )
    : undefined;
  const isField = tag === 'input' || tag === 'select' || tag === 'textarea';

  return {
    tag,
    role: el.getAttribute('role') ?? undefined,
    type,
    text: clean(el.textContent).slice(0, 200) || undefined,
    ariaLabel: clean(el.getAttribute('aria-label') || labelledBy) || undefined,
    title: clean(el.getAttribute('title')) || undefined,
    value: buttonLikeInput ? clean((el as HTMLInputElement).value) || undefined : undefined,
    name: el.getAttribute('name') ?? undefined,
    id: el.id || undefined,
    href: tag === 'a' ? (el as HTMLAnchorElement).href || undefined : undefined,
    isSubmit,
    formAction: isSubmit ? actionOf(form, el.getAttribute('formaction')) : undefined,
    form: isField && form ? { action: actionOf(form), submitLabel } : undefined,
  };
}

/** Describe the single element a locator matches (call after checking it matches exactly one). */
export async function describeElement(locator: Locator, code: string): Promise<ElementDescriptor> {
  const described = await locator.evaluate(describeInPage);
  return { ...described, locator: code };
}

/** Everything a session decided, in order (ARCHITECTURE §2.3: audit). */
export class DecisionLog {
  readonly entries: GuardrailDecision[] = [];
  /** Requests that passed, counted rather than listed. */
  allowedRequests = 0;

  add(d: Decision, stepId?: string): GuardrailDecision {
    const entry: GuardrailDecision = {
      ...d,
      at: new Date().toISOString(),
      ...(stepId ? { step_id: stepId } : {}),
    };
    this.entries.push(entry);
    return entry;
  }

  get mark(): number {
    return this.entries.length;
  }

  since(mark: number): GuardrailDecision[] {
    return this.entries.slice(mark);
  }

  /** Decisions that stopped or changed something, not the routine "allowed" ones. */
  get notable(): GuardrailDecision[] {
    return this.entries.filter((e) => e.outcome !== 'allowed');
  }

  summary(): {
    counts: Record<DecisionOutcome, number>;
    allowedRequests: number;
    notable: GuardrailDecision[];
  } {
    const counts: Record<DecisionOutcome, number> = {
      allowed: 0,
      blocked: 0,
      needs_approval: 0,
      skipped: 0,
      dismissed: 0,
    };
    for (const e of this.entries) counts[e.outcome]++;
    return { counts, allowedRequests: this.allowedRequests, notable: this.notable };
  }
}
