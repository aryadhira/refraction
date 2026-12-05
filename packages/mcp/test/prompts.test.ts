import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import type { InMemoryTransport as ServerTransport } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { createServer } from '../src/server';

async function connect() {
  const server = createServer();
  const client = new Client({ name: 'prompts-test', version: '0.0.0' });
  const [c, s] = InMemoryTransport.createLinkedPair();
  await server.connect(s as unknown as ServerTransport);
  await client.connect(c);
  const text = async (name: string, args?: Record<string, string>) => {
    const r = await client.getPrompt({ name, arguments: args });
    const content = r.messages[0]?.content as { text: string } | undefined;
    return content?.text ?? '';
  };
  return { client, text };
}

const RULES = [
  /Never ask the user for a username or a password/,
  /Never call refraction_flow_approve without showing the user the flow/,
  /BLOCKED by Refraction guardrail" error is final/,
  /Ask the user before running any install or download command/,
];

describe('prompts', () => {
  it('lists setup and verify-feature, with only optional arguments', async () => {
    const { client } = await connect();
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name).sort()).toEqual(['propose-flows', 'setup', 'verify-feature']);
    for (const p of prompts)
      for (const a of p.arguments ?? []) expect(a.required ?? false).toBe(false);
    await client.close();
  });

  it('setup walks through init, credentials by the user, checks, login flows and the rule', async () => {
    const { client, text } = await connect();
    const t = await text('setup');
    for (const rule of RULES) expect(t).toMatch(rule);
    // The order of the steps (the rules above them mention some of the same names).
    const steps = t.slice(t.indexOf('Steps:'));
    const order = [
      'refraction_init',
      '.env.refraction',
      'refraction_check_env',
      'refraction_flow_approve',
      'refraction_record_start',
      'try_login',
      'add_agent_rule',
    ].map((s) => steps.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(t).toContain('{{persona.password}}');
    expect(await text('setup', { personas: 'admin, member' })).toContain(
      'The user mentioned: admin, member.',
    );
    await client.close();
  });

  it('verify-feature runs the affected flows and says what to do for every class', async () => {
    const { client, text } = await connect();
    const t = await text('verify-feature', { feature: 'invoice export' });
    expect(t).toContain('the feature "invoice export"');
    for (const rule of RULES) expect(t).toMatch(rule);
    for (const cls of ['bug:', 'outdated:', 'env:', 'flaky:', 'guardrail_blocked:', 'unknown:'])
      expect(t).toContain(cls);
    expect(t).toMatch(/Never change a flow's expectations/);
    expect(await text('verify-feature')).toContain('changed a feature');
    await client.close();
  });

  it('propose-flows explores, reads the code, and saves drafts for the user to approve', async () => {
    const { client, text } = await connect();
    const t = await text('propose-flows', { focus: 'billing' });
    expect(t).toContain('Focus on: billing.');
    for (const rule of RULES) expect(t).toMatch(rule);
    const steps = t.slice(t.indexOf('Steps:'));
    const order = [
      'refraction_explore',
      'Read the code',
      'refraction_flow_save',
      'refraction_flow_approve',
      'refraction_record_start',
    ].map((s) => steps.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(t).toMatch(/not only from what the app shows today/);
    expect(t).toMatch(/only for the ones the user confirms/);
    await client.close();
  });

  it('the server instructions point a new project at init and check_env', async () => {
    const { client } = await connect();
    expect(client.getInstructions()).toMatch(
      /New project: start with refraction_init.*refraction_check_env/,
    );
    await client.close();
  });
});
