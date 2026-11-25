import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { McpServer, type InMemoryTransport as ServerTransport } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ApprovalTokens, askUser, type ElicitContext, elicitationSupport } from '../src/approval';

type Answer = {
  action: 'accept' | 'decline' | 'cancel';
  content?: Record<string, string | number | boolean | string[]>;
};

/** A tiny server whose only tool asks the user, wired to the SDK client in a chosen era. */
async function connect(opts: { era: 'legacy' | 'modern'; elicitation: boolean; answer?: Answer }) {
  const server = new McpServer({ name: 'test', version: '0.0.0' }, { capabilities: { tools: {} } });
  server.registerTool('ask', { inputSchema: z.object({}) }, async (_args, ctx) => {
    const r = await askUser(
      server,
      ctx as unknown as ElicitContext,
      'Approve the flow "Delete order"?',
    );
    if (r.kind === 'input_required') return r.result;
    const support = elicitationSupport(server, ctx as unknown as ElicitContext);
    return { content: [{ type: 'text' as const, text: JSON.stringify({ ...r, support }) }] };
  });
  const asked: string[] = [];
  const client = new Client(
    { name: 'test-client', version: '0.0.0' },
    {
      capabilities: opts.elicitation ? { elicitation: { form: {} } } : {},
      versionNegotiation: { mode: opts.era === 'modern' ? { pin: '2026-07-28' } : 'legacy' },
    },
  );
  if (opts.elicitation) {
    client.setRequestHandler('elicitation/create', async (req) => {
      asked.push((req.params as { message: string }).message);
      return opts.answer ?? { action: 'accept', content: { confirm: true } };
    });
  }
  const [c, s] = InMemoryTransport.createLinkedPair();
  await server.connect(s as unknown as ServerTransport);
  await client.connect(c);
  const call = async () => {
    const res = await client.callTool({ name: 'ask', arguments: {} });
    const text = (res.content as { text: string }[])[0]?.text ?? '{}';
    return JSON.parse(text) as { kind: string; decision?: string; support: string };
  };
  return { call, asked, close: () => client.close() };
}

// An McpServer connected directly serves the 2025 era only. The 2026-07-28 multi-round-trip path is
// served through `serveStdio`, so it is exercised against the built server in e2e.test.ts.
describe.each([['2025 era (push request)', 'legacy', 'legacy']] as const)(
  'askUser in the %s',
  (_label, era, support) => {
    it('is approved only when the user accepts AND ticks the box', async () => {
      const t = await connect({ era, elicitation: true });
      const r = await t.call();
      expect(r).toMatchObject({ kind: 'decision', decision: 'approved', support });
      expect(t.asked).toEqual(['Approve the flow "Delete order"?']);
      await t.close();
    });

    it('is declined when the box is not ticked', async () => {
      const t = await connect({
        era,
        elicitation: true,
        answer: { action: 'accept', content: { confirm: false } },
      });
      expect((await t.call()).decision).toBe('declined');
      await t.close();
    });

    it.each(['decline', 'cancel'] as const)(
      'is declined when the user chooses %s',
      async (action) => {
        const t = await connect({ era, elicitation: true, answer: { action } });
        expect((await t.call()).decision).toBe('declined');
        await t.close();
      },
    );

    it('reports unsupported when the host did not declare elicitation', async () => {
      const t = await connect({ era, elicitation: false });
      const r = await t.call();
      expect(r.kind).toBe('unsupported');
      expect(t.asked).toEqual([]);
      await t.close();
    });
  },
);

describe('ApprovalTokens', () => {
  const H = 'v1:sha256:aaa';
  const make = (ttl = 1000) => {
    let now = 0;
    const tokens = new ApprovalTokens(ttl, () => now);
    return { tokens, advance: (ms: number) => (now += ms) };
  };

  it('redeems a token once, for the same flow, content and risky steps', () => {
    const { tokens } = make();
    const token = tokens.issue('f', H, ['s2', 's1']);
    expect(tokens.redeem(token, 'f', H, ['s1', 's2'])).toEqual({ ok: true });
    expect(tokens.redeem(token, 'f', H, ['s1', 's2'])).toMatchObject({ ok: false });
  });

  it.each([
    ['another flow', 'g', H, ['s1'], /another flow/],
    ['edited content', 'f', 'v1:sha256:bbb', ['s1'], /changed/],
    ['different risky steps', 'f', H, ['s1', 's2'], /risky steps differ/],
  ])('rejects %s, and burns the token', (_n, flow, hash, risky, reason) => {
    const { tokens } = make();
    const token = tokens.issue('f', H, ['s1']);
    const r = tokens.redeem(token, flow, hash, risky);
    expect(r.ok === false && r.reason).toMatch(reason);
    expect(tokens.redeem(token, 'f', H, ['s1'])).toMatchObject({ ok: false });
  });

  it('expires, and rejects unknown tokens', () => {
    const { tokens, advance } = make(1000);
    const token = tokens.issue('f', H, []);
    advance(1001);
    expect(tokens.redeem(token, 'f', H, [])).toMatchObject({
      ok: false,
      reason: 'the token expired',
    });
    expect(tokens.redeem('nope', 'f', H, [])).toMatchObject({ ok: false });
  });
});
