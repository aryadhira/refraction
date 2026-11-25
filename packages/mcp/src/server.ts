import { McpServer } from '@modelcontextprotocol/server';
import { ActionKindSchema, ExpectKindSchema, type GuardrailDecision } from '@refraction/core';
import { runFlows } from '@refraction/runner';
import { z } from 'zod';
import { projectDir, Recorder } from './recording-state';

export const VERSION = '0.0.0';

const INSTRUCTIONS = `Refraction records user flows in a real browser and turns them into Playwright tests.
Workflow: refraction_record_start (login flow "_login.<persona>" first, kind "login") → read the snapshot →
refraction_act / refraction_expect using refs from the LATEST snapshot → refraction_record_finish → refraction_run.
Use "{{persona.username}}" and "{{persona.password}}" as fill values for credentials; never type real secrets.
Guardrails are enforced in code: risky actions (delete, pay, send, …), other hosts and payment or email APIs are blocked.
A "BLOCKED by Refraction guardrail" error is final: do not retry, do not look for another way to trigger it, and tell the user.
Only the user can allow a blocked action.`;

type Content = { type: 'text'; text: string };

function ok(data: Record<string, unknown>, snapshot?: string) {
  const content: Content[] = [{ type: 'text', text: JSON.stringify(data, null, 2) }];
  if (snapshot !== undefined) content.push({ type: 'text', text: `Snapshot:\n${snapshot}` });
  return { content };
}

/** Only what a guardrail stopped or changed; routine "allowed" decisions are noise for the agent. */
const notable = (decisions: readonly GuardrailDecision[]) =>
  decisions.filter((d) => d.outcome !== 'allowed');

function fail(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return { content: [{ type: 'text' as const, text: `Error: ${message}` }], isError: true };
}

/** Wrap a handler so errors become tool errors the agent can read, not protocol failures. */
function guarded<A>(fn: (args: A) => Promise<ReturnType<typeof ok>>) {
  return async (args: A) => {
    try {
      return await fn(args);
    } catch (e) {
      console.error('[refraction]', e);
      return fail(e);
    }
  };
}

const FlowInputSchema = z.object({
  id: z.string().describe('kebab-case id, or "_login.<persona>" for a login flow'),
  name: z.string().describe('Plain-language name, e.g. "Admin creates a draft invoice"'),
  persona: z.string().describe('Persona from .refraction/config.yaml, e.g. "admin"'),
  kind: z.enum(['flow', 'login']).optional().describe('"login" for the persona login flow'),
  steps: z
    .array(
      z.object({
        id: z.string().describe('Short step id, e.g. "s1"'),
        do: z.string().describe('What the user does, in plain language'),
        expect: z.array(z.string()).optional().describe('Expected outcomes, in plain language'),
      }),
    )
    .min(1),
});

export function createServer(recorder = new Recorder()): McpServer {
  const server = new McpServer(
    { name: 'refraction', version: VERSION },
    { capabilities: { tools: {} }, instructions: INSTRUCTIONS },
  );

  server.registerTool(
    'refraction_record_start',
    {
      description:
        'Start recording a user flow in a browser. Record the persona login flow (kind "login", id "_login.<persona>") before any other flow for that persona. Returns an accessibility snapshot with element refs.',
      inputSchema: z.object({ flow: FlowInputSchema }),
    },
    guarded(async ({ flow }) => {
      const r = await recorder.start(flow);
      return ok(
        {
          recording: r.flow.id,
          persona: r.flow.persona,
          url: r.url,
          ...(r.warnings.length ? { warnings: r.warnings } : {}),
          next_step: 'Call refraction_act with action "navigate" and a path, e.g. "/login".',
        },
        r.snapshot,
      );
    }),
  );

  server.registerTool(
    'refraction_snapshot',
    {
      description:
        'Get a fresh accessibility snapshot of the current page (optionally scoped to one ref). Refs from older snapshots become invalid.',
      inputSchema: z.object({ ref: z.string().optional() }),
    },
    guarded(async ({ ref }) => {
      const session = recorder.current.session;
      return ok({ url: session.page.url() }, await session.snapshot(ref));
    }),
  );

  server.registerTool(
    'refraction_act',
    {
      description:
        'Perform one user action and record it under a flow step. Use refs from the latest snapshot. For credentials, use value "{{persona.username}}" or "{{persona.password}}". Risky actions are blocked by a guardrail; a block is final, ask the user instead of retrying.',
      inputSchema: z.object({
        step_id: z.string().describe('The flow step this action belongs to, e.g. "s2"'),
        action: ActionKindSchema,
        ref: z.string().optional().describe('Element ref, e.g. "e7" (not for navigate)'),
        url: z.string().optional().describe('For navigate: a path such as "/invoices/new"'),
        value: z.string().optional().describe('For fill, select (option label) and press (key)'),
      }),
    },
    guarded(async (input) => {
      const r = await recorder.current.session.act(input);
      return ok(
        {
          recorded: r.entry,
          url: r.url,
          ...(r.entry.quality?.fragile ? { warning: r.entry.quality.reasons } : {}),
          ...(notable(r.decisions).length ? { guardrail: notable(r.decisions) } : {}),
        },
        r.snapshot,
      );
    }),
  );

  server.registerTool(
    'refraction_expect',
    {
      description:
        'Check an expected outcome now and record it as an assertion. kinds: visible, hidden, text (contains), value, count, url (path).',
      inputSchema: z.object({
        step_id: z.string(),
        kind: ExpectKindSchema,
        ref: z.string().optional().describe('Element ref (not for url)'),
        expected: z.union([z.string(), z.number()]).optional(),
      }),
    },
    guarded(async (input) => {
      const r = await recorder.current.session.expect(input);
      return ok(
        {
          recorded: r.entry,
          url: r.url,
          ...(notable(r.decisions).length ? { guardrail: notable(r.decisions) } : {}),
        },
        r.snapshot,
      );
    }),
  );

  server.registerTool(
    'refraction_record_finish',
    {
      description:
        'Finish the recording: write the recording and generated Playwright spec, then replay it once headless.',
      inputSchema: z.object({}),
    },
    guarded(async () => {
      const { files, replay, guardrail } = await recorder.finish();
      return ok({
        files,
        guardrail: {
          counts: guardrail.counts,
          allowed_requests: guardrail.allowedRequests,
          notable: guardrail.notable,
        },
        replay: {
          ok: replay.ok,
          passed: replay.passed,
          failed: replay.failed,
          setupFailed: replay.setupFailed,
          tests: replay.tests,
          globalErrors: replay.globalErrors,
        },
        next_step: replay.ok
          ? 'Recorded and verified. Call refraction_run to run flows.'
          : 'Replay failed. Read the error, then re-record the flow.',
      });
    }),
  );

  server.registerTool(
    'refraction_record_abort',
    {
      description: 'Abort the current recording without writing anything.',
      inputSchema: z.object({}),
    },
    guarded(async () => {
      await recorder.abort();
      return ok({ aborted: true });
    }),
  );

  server.registerTool(
    'refraction_run',
    {
      description:
        'Run recorded flows with Playwright (deterministic, headless). Login setups run first automatically.',
      inputSchema: z.object({
        flow_ids: z.array(z.string()).optional().describe('Flow ids to run; default all'),
        repeat_each: z.number().int().min(1).max(50).optional(),
      }),
    },
    guarded(async ({ flow_ids, repeat_each }) => {
      const r = await runFlows({
        projectDir: projectDir(),
        files: flow_ids?.map((id) => `${id}.spec.ts`),
        repeatEach: repeat_each,
      });
      return ok({
        ok: r.ok,
        passed: r.passed,
        failed: r.failed,
        flaky: r.flaky,
        setupFailed: r.setupFailed,
        durationMs: r.durationMs,
        failures: r.tests.filter((t) => t.status === 'failed'),
        globalErrors: r.globalErrors,
      });
    }),
  );

  return server;
}
