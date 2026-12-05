import { McpServer } from '@modelcontextprotocol/server';
import {
  ActionKindSchema,
  ExpectKindSchema,
  FlowSaveInputSchema,
  FlowStatusSchema,
  type GuardrailDecision,
} from '@refraction/core';
import { z } from 'zod';
import { ApprovalTokens, askUser, type ElicitContext } from './approval';
import { checkEnvTool } from './check-env';
import { exploreTool } from './explore';
import {
  deleteFlowTool,
  getFlowTool,
  listFlowsTool,
  prepareApproval,
  recordApproval,
  saveFlowTool,
  statusView,
} from './flows';
import { initTool } from './init';
import { registerPrompts } from './prompts';
import { projectDir, Recorder } from './recording-state';
import { resetTool } from './reset';
import { chooseFlows, executeRun, getRunTool, reportTool, runView } from './runs';

export const VERSION = '0.0.0';

const INSTRUCTIONS = `Refraction records user flows in a real browser and turns them into Playwright tests.
New project: start with refraction_init (or the "setup" prompt), then refraction_check_env, and fix what it lists.
To propose flows: refraction_explore the running app (it never clicks anything), read the code, save drafts (the "propose-flows" prompt).
Workflow: refraction_flow_save (plain-language steps and expectations, as a draft) → show the flow to the user →
refraction_flow_approve (only after the user confirms; never on their behalf) → refraction_record_start with the flow_id
(the login flow "_login.<persona>" first, kind "login") → read the snapshot → refraction_act / refraction_expect using refs
from the LATEST snapshot → refraction_record_finish → refraction_run.
A flow is only recorded while its approval matches its current steps: editing a flow sends it back to draft.
Use "{{persona.username}}" and "{{persona.password}}" as fill values for credentials; never type real secrets.
Guardrails are enforced in code: risky actions (delete, pay, send, …), other hosts and payment or email APIs are blocked.
A "BLOCKED by Refraction guardrail" error is final: do not retry, do not look for another way to trigger it, and tell the user.
Only the user can allow a risky step, by approving the flow with that step listed in approved_risky_steps.
If the project has a reset_command in its config, Refraction runs it before every run and recording so flows start from the same data; a failed reset is "env", not a test result. refraction_report gives an HTML report of a run to show the user.`;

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
function guarded<A, R>(fn: (args: A, ctx: ElicitContext) => Promise<R>) {
  return async (args: A, ctx: unknown) => {
    try {
      return await fn(args, ctx as ElicitContext);
    } catch (e) {
      console.error('[refraction]', e);
      return fail(e);
    }
  };
}

export function createServer(recorder = new Recorder()): McpServer {
  const server = new McpServer(
    { name: 'refraction', version: VERSION },
    { capabilities: { tools: {}, prompts: {} }, instructions: INSTRUCTIONS },
  );

  const tokens = new ApprovalTokens();

  server.registerTool(
    'refraction_flow_save',
    {
      description:
        'Create or update a flow as a DRAFT: persona, plain-language steps and expected outcomes, taken from the code and the UI. Status and approval can not be set here. Changing steps or expectations of an approved flow sends it back to draft. Afterwards show the flow to the user and ask for their confirmation.',
      inputSchema: z.object({ flow: FlowSaveInputSchema }),
    },
    guarded(async ({ flow }) =>
      ok(await saveFlowTool(projectDir(), FlowSaveInputSchema.parse(flow))),
    ),
  );

  server.registerTool(
    'refraction_flow_list',
    {
      description:
        'List flows with the status that counts (draft, approved, active, stale). A flow edited after approval is listed as draft, with a note.',
      inputSchema: z.object({
        status: FlowStatusSchema.optional(),
        persona: z.string().optional(),
      }),
    },
    guarded(async (filter) => ok(await listFlowsTool(projectDir(), filter))),
  );

  server.registerTool(
    'refraction_flow_get',
    {
      description:
        'Get one flow: its steps, its status, its approval and whether it has a recording.',
      inputSchema: z.object({ flow_id: z.string() }),
    },
    guarded(async ({ flow_id }) => ok(await getFlowTool(projectDir(), flow_id))),
  );

  server.registerTool(
    'refraction_flow_delete',
    {
      description:
        'Delete a flow and the recording and spec Refraction generated for it. Only when the user asks.',
      inputSchema: z.object({ flow_id: z.string() }),
    },
    guarded(async ({ flow_id }) => ok(await deleteFlowTool(projectDir(), flow_id))),
  );

  server.registerTool(
    'refraction_flow_approve',
    {
      description:
        "Ask the USER to approve a flow so it can be recorded. NEVER call this without the user having seen the flow and said yes, and never approve on their behalf. The user is asked directly when their tool supports it; otherwise this returns a token and a text to show the user, and you call it again with the token and the user's exact reply. Steps listed in approved_risky_steps are steps where the user allows the risky action (delete, pay, send, …) of that one step.",
      inputSchema: z.object({
        flow_id: z.string(),
        approved_risky_steps: z
          .array(z.string())
          .optional()
          .describe(
            'Step ids in which the user allows a risky action. Leave out unless the user said so.',
          ),
        confirmation: z
          .object({
            token: z.string(),
            user_said: z.string().min(1).describe("The user's own reply, word for word"),
          })
          .optional()
          .describe('Second call only, when this tool asked you to show the flow to the user'),
      }),
    },
    guarded(async ({ flow_id, approved_risky_steps, confirmation }, ctx) => {
      const dir = projectDir();
      const prepared = await prepareApproval(dir, flow_id, approved_risky_steps);
      if (prepared.alreadyApproved) {
        const view = statusView(prepared.flow);
        return ok({
          flow_id,
          status: view.status,
          note: 'Already approved with exactly these risky steps. Nothing to do.',
        });
      }
      const message = `${prepared.text}\n\nTick the box and accept to approve this flow. Decline if anything is wrong.`;

      // The host asks the user directly. This also means an agent can not bypass the question by
      // passing a confirmation: when the host can ask, we always ask.
      const asked = await askUser(server, ctx, message);
      if (asked.kind === 'input_required') return asked.result;
      if (asked.kind === 'decision') {
        if (asked.decision === 'declined') {
          return ok({
            flow_id,
            approved: false,
            next_step:
              'The user declined. Do not ask again with the same flow. Ask them what to change, then update the flow with refraction_flow_save.',
          });
        }
        const approved = await recordApproval(dir, prepared, { via: 'elicitation' });
        return ok({
          flow_id,
          approved: true,
          status: statusView(approved).status,
          approved_risky_steps: approved.approval?.approved_risky_steps ?? [],
          next_step: 'Call refraction_record_start to record it.',
        });
      }

      // Chat fallback: the host can't ask the user, so the agent relays their words.
      if (!confirmation) {
        return ok({
          flow_id,
          status: 'needs_user_confirmation',
          show_the_user: prepared.text,
          confirmation_token: tokens.issue(flow_id, prepared.hash, prepared.riskySteps),
          next_step:
            'Show the flow above to the user, word for word, and ask them to confirm. Only after they reply, call refraction_flow_approve again with the same flow_id and approved_risky_steps plus confirmation: { token, user_said } where user_said is their reply. Do not approve on their behalf. If they ask for changes, update the flow instead.',
        });
      }
      const redeemed = tokens.redeem(
        confirmation.token,
        flow_id,
        prepared.hash,
        prepared.riskySteps,
      );
      if (!redeemed.ok) {
        throw new Error(
          `The confirmation was not accepted: ${redeemed.reason}. Call refraction_flow_approve again without a confirmation to start over.`,
        );
      }
      const approved = await recordApproval(dir, prepared, {
        via: 'chat',
        user_said: confirmation.user_said,
      });
      return ok({
        flow_id,
        approved: true,
        status: statusView(approved).status,
        approved_risky_steps: approved.approval?.approved_risky_steps ?? [],
        next_step: 'Call refraction_record_start to record it.',
      });
    }),
  );

  server.registerTool(
    'refraction_record_start',
    {
      description:
        'Start recording an APPROVED flow in a browser (see refraction_flow_save and refraction_flow_approve). Record the persona login flow (kind "login", id "_login.<persona>") before any other flow for that persona. Returns the steps to perform and an accessibility snapshot with element refs.',
      inputSchema: z.object({ flow_id: z.string() }),
    },
    guarded(async ({ flow_id }) => {
      const r = await recorder.start(flow_id);
      return ok(
        {
          recording: r.file.id,
          persona: r.file.persona,
          url: r.url,
          steps: r.file.steps,
          approved_risky_steps: r.file.approval?.approved_risky_steps ?? [],
          ...(r.warnings.length ? { warnings: r.warnings } : {}),
          next_step:
            'Perform each step in order with refraction_act and refraction_expect, using the step ids above. Start with action "navigate" and a path, e.g. "/login".',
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
      recorder.checkStep(input.step_id);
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
      recorder.checkStep(input.step_id);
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
      const done = await recorder.finish();
      const { files, replay, guardrail } = done;
      return ok({
        files,
        flow_status: done.flowStatus,
        ...(done.note ? { note: done.note } : {}),
        // Risky actions Refraction performed under the user's approval: show them to the user.
        ...(done.riskyActions.length ? { risky_actions_performed: done.riskyActions } : {}),
        guardrail: {
          counts: guardrail.counts,
          allowed_requests: guardrail.allowedRequests,
          notable: guardrail.notable,
        },
        replay,
        next_step: replay.ok
          ? 'Recorded and verified; the flow is now active. Call refraction_run to run active flows.'
          : `The replay did not pass (${replay.class}): ${replay.reason} The flow stays approved but not active. See refraction_run_get with run_id ${replay.run_id}.`,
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
        'Run ACTIVE flows with Playwright (deterministic, headless, guarded). Login setups run first automatically. Default: all active flows. Each flow comes back with a class: passed, bug (fix the app), outdated (the flow is stale: record it again), env (not a test result: tell the user), flaky, guardrail_blocked (ask the user), or unknown. Every flow has a next_step: follow it.',
      inputSchema: z.object({
        flow_ids: z
          .array(z.string())
          .optional()
          .describe('Flow ids to run; default all active flows'),
        repeat_each: z.number().int().min(1).max(50).optional(),
      }),
    },
    guarded(async ({ flow_ids, repeat_each }) => {
      const dir = projectDir();
      const flows = await chooseFlows(dir, flow_ids);
      return ok(runView(await executeRun(dir, { flows, repeatEach: repeat_each, trigger: 'run' })));
    }),
  );

  server.registerTool(
    'refraction_init',
    {
      description:
        'Set up Refraction in this project: detects the framework, package manager and dev server URL, and writes .refraction/config.yaml, .gitignore lines, an EMPTY .env.refraction for the test users, and a draft login flow per test user. Never overwrites a file, never installs packages, downloads browsers or starts the dev server: it returns the commands for that. Ask the user which test users (personas) exist first. Never ask the user for passwords: they fill in .env.refraction themselves. add_agent_rule only when the user wants it.',
      inputSchema: z.object({
        base_url: z
          .string()
          .optional()
          .describe('The dev server URL, if detection should not decide'),
        personas: z
          .array(
            z.object({
              name: z.string().describe('lower snake case, e.g. "admin"'),
              description: z.string().optional(),
            }),
          )
          .optional()
          .describe('The test users; default one persona "user"'),
        add_agent_rule: z
          .boolean()
          .optional()
          .describe('Only if the user asked for the agent rule'),
        agent_rule_target: z.enum(['CLAUDE.md', 'AGENTS.md', 'cursor']).optional(),
      }),
    },
    guarded(async (args) => ok(await initTool(projectDir(), args))),
  );

  server.registerTool(
    'refraction_check_env',
    {
      description:
        'Check that everything needed to record and run flows is in place, in the order a new user runs into it: config, allowed host, dev server, @playwright/test, browsers, test-user credentials (only whether they are set, never their values) and each login flow. Returns ready, the blockers in order with the exact fix for each, and next_step. try_login really signs in with the recorded login flow; only when the user wants it.',
      inputSchema: z.object({
        persona: z.string().optional().describe('Check only this test user'),
        try_login: z.boolean().optional().describe('Really sign in with the recorded login flow'),
      }),
    },
    guarded(async (args) => ok(await checkEnvTool(projectDir(), args))),
  );

  server.registerTool(
    'refraction_explore',
    {
      description:
        "Crawl the running app to see its routes, forms and buttons before proposing flows. It only opens links it finds; it never clicks, types or submits, never follows logout or destructive links, and lists risky controls without touching them. With a persona, it uses that test user's recorded login. Returns a compact site map; the full data is in .refraction/explore/latest.json.",
      inputSchema: z.object({
        persona: z
          .string()
          .optional()
          .describe('Crawl as this test user (its login flow must be recorded)'),
        start_path: z
          .string()
          .optional()
          .describe('Where to start, e.g. "/dashboard"; default "/"'),
        max_pages: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe('Lower the page limit from the config'),
      }),
    },
    guarded(async (args) => ok(await exploreTool(projectDir(), args))),
  );

  server.registerTool(
    'refraction_reset',
    {
      description:
        "Run the project's reset_command (from .refraction/config.yaml) now, to put the app's data back to a known state. Refraction also runs it before every run and before recording a flow. Takes no input: the command can only come from the config.",
      inputSchema: z.object({}),
    },
    guarded(async () => ok(await resetTool(projectDir()))),
  );

  server.registerTool(
    'refraction_report',
    {
      description:
        'The HTML report of a run (the latest by default): one static page with the class of every flow, the failing step, expected and received, the steps in plain language and screenshots of flows that did not pass. Returns its path and a file:// link to show the user. It does not open a browser.',
      inputSchema: z.object({ run_id: z.string().optional() }),
    },
    guarded(async ({ run_id }) => ok(await reportTool(projectDir(), run_id))),
  );

  server.registerTool(
    'refraction_run_get',
    {
      description:
        'Details of an earlier run: the class of every flow, the failing step, expected and received values, and where the evidence is (screenshots and traces under .refraction/runs/<run_id>/).',
      inputSchema: z.object({ run_id: z.string() }),
    },
    guarded(async ({ run_id }) => ok(await getRunTool(projectDir(), run_id))),
  );

  registerPrompts(server);

  return server;
}
