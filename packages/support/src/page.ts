/// <reference lib="dom" />
// Runs inside every page and frame of a Refraction run (ADR-0025). It is bundled into one script,
// so it may only import the engine entry of `core`, which has no `zod` and no Node imports.
import {
  assessAction,
  describeInPage,
  describeTarget,
  type ElementDescriptor,
  type Guardrails,
} from '@refraction/core/engine';

export interface PageConfig {
  guardrails: Guardrails;
  /** Targets the user approved, as `button "Delete order 7"` (what `describeTarget` returns). */
  approvedRisky: string[];
}

/** Elements that are an action in their own right. A click inside one counts as a click on it. */
const INTERACTIVE =
  'button, a[href], input, select, textarea, summary, label, [role="button"], [role="menuitem"], [role="menuitemcheckbox"], [role="link"]';

/** Plain elements are judged only when small: a click on a page-sized container says nothing. */
const MAX_PLAIN_TEXT = 80;

type Report = (message: string) => void;

function pickElement(event: Event): Element | undefined {
  // composedPath sees through shadow DOM, where event.target is retargeted to the host.
  const path = event.composedPath();
  for (const node of path) {
    if (node instanceof Element && node.matches(INTERACTIVE)) {
      // A click on a label is forwarded to its control, which gets its own click event.
      if (node instanceof HTMLLabelElement) return node.control ?? undefined;
      return node;
    }
  }
  const first = path[0];
  if (first instanceof Element && (first.textContent ?? '').trim().length <= MAX_PLAIN_TEXT) {
    return first;
  }
  return undefined;
}

const actionOf = (form: HTMLFormElement, own: string | null): string => {
  try {
    return new URL(own ?? form.getAttribute('action') ?? '', document.baseURI).href;
  } catch {
    return own ?? '';
  }
};

export function install(config: PageConfig): void {
  const w = window as unknown as { __rfReport?: Report; __rfInstalled?: boolean };
  if (w.__rfInstalled) return;
  w.__rfInstalled = true;
  const approved = new Set(config.approvedRisky);

  const report = (payload: unknown): void => {
    try {
      w.__rfReport?.(JSON.stringify(payload));
    } catch {
      // The binding may not exist yet in a frame that is still starting; the block still applies.
    }
  };

  /** Judge one action. Returns true when it was stopped. */
  const judge = (
    event: Event,
    descriptor: ElementDescriptor,
    action: string,
    key?: string,
  ): boolean => {
    const decision = assessAction(
      descriptor,
      { action, key, mode: 'run', stepApproved: approved.has(describeTarget(descriptor)) },
      config.guardrails,
    );
    if (decision.outcome === 'allowed') {
      if (decision.approvedRisk) report({ kind: 'approved', decision });
      return false;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    report({ kind: 'blocked', decision });
    return true;
  };

  const onClick = (event: Event): void => {
    const el = pickElement(event);
    if (el) judge(event, describeInPage(el) as ElementDescriptor, 'click');
  };

  const onSubmit = (event: Event): void => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    const submitter = (event as SubmitEvent).submitter ?? undefined;
    const described = describeInPage(submitter ?? form) as ElementDescriptor;
    judge(
      event,
      {
        ...described,
        isSubmit: true,
        formAction: actionOf(form, submitter?.getAttribute('formaction') ?? null),
      },
      'click',
    );
  };

  const onKeydown = (event: Event): void => {
    const key = (event as KeyboardEvent).key;
    if (key !== 'Enter') return;
    const target = event.composedPath()[0];
    // Enter in a text field submits its form; on a button it becomes a click, judged above.
    if (target instanceof HTMLInputElement && target.form) {
      judge(event, describeInPage(target) as ElementDescriptor, 'press', key);
    }
  };

  // Capture phase on window: before any handler the app registered.
  window.addEventListener('click', onClick, true);
  window.addEventListener('auxclick', onClick, true);
  window.addEventListener('submit', onSubmit, true);
  window.addEventListener('keydown', onKeydown, true);
}
