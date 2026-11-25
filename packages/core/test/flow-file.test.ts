import { describe, expect, it } from 'vitest';
import {
  approveFlow,
  canRecord,
  contentHash,
  effectiveStatus,
  type FlowFile,
  FlowFileSchema,
  FlowLifecycleError,
  FlowSaveInputSchema,
  HASH_PREFIX,
  markStale,
  recordFinished,
  renderForApproval,
  saveFlow,
} from '../src';

const input = (over: Record<string, unknown> = {}) =>
  FlowSaveInputSchema.parse({
    id: 'delete-order',
    name: 'Delete an order',
    persona: 'admin',
    preconditions: ['Order 7 exists'],
    steps: [
      { id: 's1', do: 'Open the orders page', expect: ['The orders list is shown'] },
      { id: 's2', do: 'Delete order 7', expect: ['The order is gone'] },
    ],
    ...over,
  });

const draft = (over: Record<string, unknown> = {}): FlowFile =>
  saveFlow(undefined, input(over)).file;
const approved = (over: Record<string, unknown> = {}, risky: string[] = []): FlowFile =>
  approveFlow(draft(over), { via: 'chat', user_said: 'yes', approved_risky_steps: risky });

describe('FlowSaveInputSchema', () => {
  it('cannot carry a status or an approval', () => {
    for (const forged of [{ status: 'approved' }, { approval: { via: 'chat' } }]) {
      const r = FlowSaveInputSchema.safeParse({
        id: 'x',
        name: 'x',
        persona: 'admin',
        steps: [{ id: 's1', do: 'x' }],
        ...forged,
      });
      expect(r.success).toBe(false);
    }
  });

  it('applies the shared flow rules', () => {
    const r = FlowSaveInputSchema.safeParse({
      id: 'login',
      name: 'x',
      persona: 'admin',
      kind: 'login',
      steps: [
        { id: 's1', do: 'x' },
        { id: 's1', do: 'y' },
      ],
    });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain('_login.admin');
    expect(JSON.stringify(r.error?.issues)).toContain('duplicate step id');
  });
});

describe('contentHash', () => {
  const base = draft();

  it('is stable and versioned', () => {
    expect(contentHash(base)).toBe(contentHash({ ...base }));
    expect(contentHash(base)).toMatch(new RegExp(`^${HASH_PREFIX}[0-9a-f]{64}$`));
  });

  it('ignores surrounding whitespace and fields that need no approval', () => {
    const tweaked = {
      ...base,
      name: 'A different name',
      description: 'new text',
      priority: 'critical' as const,
      source: { generated_by: 'user' as const, derived_from: ['x'] },
      steps: base.steps.map((s) => ({
        ...s,
        do: `  ${s.do} `,
        expect: s.expect.map((e) => `${e}\n`),
      })),
    };
    expect(contentHash(tweaked)).toBe(contentHash(base));
  });

  it('changes with the persona, preconditions, steps and expectations', () => {
    const h = contentHash(base);
    const variants: FlowFile[] = [
      { ...base, persona: 'member' },
      { ...base, preconditions: [] },
      { ...base, steps: [...base.steps].reverse() },
      { ...base, steps: base.steps.map((s) => ({ ...s, do: `${s.do}!` })) },
      { ...base, steps: base.steps.map((s) => ({ ...s, expect: [] })) },
    ];
    for (const v of variants) expect(contentHash(v)).not.toBe(h);
  });
});

describe('effectiveStatus', () => {
  it('is a draft until approved', () => {
    expect(effectiveStatus(draft())).toEqual({ status: 'draft' });
  });

  it('is approved while the approved content is unchanged', () => {
    expect(effectiveStatus(approved())).toEqual({ status: 'approved' });
  });

  it('falls back to draft when the steps are edited by hand', () => {
    const f = approved();
    const edited = { ...f, steps: f.steps.map((s) => ({ ...s, do: 'Delete EVERYTHING' })) };
    expect(edited.status).toBe('approved'); // the file still says so
    expect(effectiveStatus(edited)).toEqual({ status: 'draft', reason: 'edited_after_approval' });
  });

  it('falls back to draft when a file claims a status but has no approval', () => {
    const forged = FlowFileSchema.parse({ ...draft(), status: 'active' });
    expect(effectiveStatus(forged)).toEqual({ status: 'draft', reason: 'no_approval' });
  });

  it('is valid again when the edit is reverted', () => {
    const f = approved();
    const edited = { ...f, steps: f.steps.map((s) => ({ ...s, do: 'x' })) };
    expect(effectiveStatus({ ...edited, steps: f.steps }).status).toBe('approved');
  });
});

describe('saveFlow', () => {
  it('creates a draft with no approval', () => {
    const r = saveFlow(undefined, input());
    expect(r.file.status).toBe('draft');
    expect(r.file.approval).toBeUndefined();
    expect(r.contentChanged).toBe(true);
  });

  it('keeps the approval when only the name, priority or description change', () => {
    const f = approved({}, ['s2']);
    const r = saveFlow(
      f,
      input({ name: 'Renamed', priority: 'critical', description: 'More words' }),
    );
    expect(r.contentChanged).toBe(false);
    expect(r.demoted).toBe(false);
    expect(r.file.status).toBe('approved');
    expect(r.file.approval).toEqual(f.approval);
    expect(r.file.name).toBe('Renamed');
  });

  it('sends an approved flow back to draft when steps or expectations change', () => {
    const f = approved({}, ['s2']);
    const r = saveFlow(
      f,
      input({
        steps: [
          { id: 's1', do: 'Open the orders page', expect: ['The orders list is shown'] },
          { id: 's2', do: 'Delete order 7', expect: ['A different outcome'] },
        ],
      }),
    );
    expect(r.contentChanged).toBe(true);
    expect(r.demoted).toBe(true);
    expect(r.file.status).toBe('draft');
    expect(r.file.approval).toBeUndefined();
  });

  it('cannot keep a status through a save: an active flow edited back to the same text stays active', () => {
    const active = recordFinished(approved(), true);
    const r = saveFlow(active, input());
    expect(r.file.status).toBe('active');
    expect(r.contentChanged).toBe(false);
  });

  it('restores a hand-edited flow when the agent saves the approved text again', () => {
    const f = approved();
    const edited = { ...f, steps: f.steps.map((s) => ({ ...s, do: 'x' })) };
    const r = saveFlow(edited, input());
    expect(r.file.status).toBe('approved');
    expect(effectiveStatus(r.file).status).toBe('approved');
  });
});

describe('approveFlow', () => {
  it('approves a draft and records how and when', () => {
    const now = new Date('2026-11-25T10:00:00Z');
    const f = approveFlow(draft(), { via: 'elicitation', now });
    expect(f.status).toBe('approved');
    expect(f.approval).toMatchObject({
      via: 'elicitation',
      approved_at: '2026-11-25T10:00:00.000Z',
      approved_risky_steps: [],
    });
    expect(f.approval?.content_hash).toBe(contentHash(f));
  });

  it('stores the user reply for a chat approval and de-duplicates risky steps', () => {
    const f = approveFlow(draft(), {
      via: 'chat',
      user_said: 'yes, delete it',
      approved_risky_steps: ['s2', 's2'],
    });
    expect(f.approval).toMatchObject({ user_said: 'yes, delete it', approved_risky_steps: ['s2'] });
  });

  it('rejects risky step ids that are not in the flow', () => {
    expect(() => approveFlow(draft(), { via: 'chat', approved_risky_steps: ['s9'] })).toThrow(
      FlowLifecycleError,
    );
  });

  it('amends the risky steps of a valid flow without changing its status', () => {
    const active = recordFinished(approved(), true);
    const amended = approveFlow(active, { via: 'elicitation', approved_risky_steps: ['s2'] });
    expect(amended.status).toBe('active');
    expect(amended.approval?.approved_risky_steps).toEqual(['s2']);
  });

  it('re-approves an edited flow as approved (it was effectively a draft)', () => {
    const f = recordFinished(approved(), true);
    const edited = { ...f, steps: f.steps.map((s) => ({ ...s, do: `${s.do} now` })) };
    const again = approveFlow(edited, { via: 'chat', user_said: 'ok' });
    expect(again.status).toBe('approved');
    expect(effectiveStatus(again).status).toBe('approved');
  });

  it('produces a file the schema accepts', () => {
    expect(() => FlowFileSchema.parse(approved({}, ['s2']))).not.toThrow();
  });
});

describe('canRecord and the lifecycle', () => {
  it('refuses a draft and explains what to do', () => {
    const r = canRecord(draft());
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.reason).toMatch(/refraction_flow_approve/);
  });

  it('says why an edited flow can not be recorded', () => {
    const f = approved();
    const edited = { ...f, steps: f.steps.map((s) => ({ ...s, do: 'x' })) };
    const r = canRecord(edited);
    expect(r.ok === false && r.reason).toMatch(/edited after the user approved/);
  });

  it('allows approved, active and stale flows (stale needs no new approval)', () => {
    const a = approved();
    const active = recordFinished(a, true);
    const stale = markStale(active);
    for (const f of [a, active, stale]) expect(canRecord(f)).toEqual({ ok: true });
  });

  it('active after a passing replay, approved after a failing one', () => {
    expect(recordFinished(approved(), true).status).toBe('active');
    expect(recordFinished(recordFinished(approved(), true), false).status).toBe('approved');
  });

  it('refuses to finish a recording for a draft', () => {
    expect(() => recordFinished(draft(), true)).toThrow(FlowLifecycleError);
  });

  it('only an active flow becomes stale', () => {
    expect(() => markStale(approved())).toThrow(/only an active flow/);
    expect(() => markStale(draft())).toThrow(FlowLifecycleError);
    expect(markStale(recordFinished(approved(), true)).status).toBe('stale');
  });
});

describe('renderForApproval', () => {
  it('shows steps, expectations and preconditions in plain language', () => {
    const text = renderForApproval(approved());
    expect(text).toContain('Flow: Delete an order');
    expect(text).toContain('Order 7 exists');
    expect(text).toContain('1. Open the orders page');
    expect(text).toContain('expect: The order is gone');
    expect(text).not.toContain('RISKY');
  });

  it('calls out the risky steps the user is allowing', () => {
    const text = renderForApproval(approved({}, ['s2']), ['s2']);
    expect(text).toContain('2. Delete order 7   [RISKY: you are allowing this]');
    expect(text).toMatch(/Refraction will perform the risky action in these steps only/);
  });
});
