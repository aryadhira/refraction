import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';

/**
 * MCP prompts (ADR-0028). They are instructions for the coding agent, shown to it when the user picks
 * them (Claude Code lists them as slash commands). Every argument is optional: hosts differ in how
 * they pass prompt arguments. Each prompt repeats the rules that always apply.
 */

const RULES = `Rules that always apply:
- Never ask the user for a username or a password, and never type one. Test-user credentials go in \`.env.refraction\`, which the user fills in themselves.
- Never call refraction_flow_approve without showing the user the flow and getting their explicit yes. Never approve on their behalf.
- A "BLOCKED by Refraction guardrail" error is final: tell the user, do not retry and do not look for a way around it.
- Ask the user before running any install or download command.`;

export function setupPrompt(personas?: string): string {
  const who = personas?.trim() ? ` The user mentioned: ${personas.trim()}.` : '';
  return `Set up Refraction (UI tests for this app) step by step. Keep the user in the loop and keep each message short.

${RULES}

Steps:
1. Ask the user which test users the app's flows need, one per role (for example "admin" and "member").${who} They should be accounts made for testing, with no 2FA or CAPTCHA.
2. Call refraction_init with those personas (lower snake case names). Tell the user in one or two sentences what it created.
3. Ask the user to open \`.env.refraction\`, fill in each REFRACTION_<NAME>_USERNAME and REFRACTION_<NAME>_PASSWORD themselves, and tell you when they are done. Do not read or repeat the values.
4. Call refraction_check_env. Fix the blockers one at a time, in the order given, following each fix: ask before running install commands, and ask the user to start the dev server if it is not running. Call refraction_check_env again after each fix.
5. For each persona, show the user the draft login flow \`_login.<name>\` (refraction_flow_get) in plain language, change it with refraction_flow_save if they want, and call refraction_flow_approve once they confirm.
6. Record each login flow: refraction_record_start with its flow_id, then perform the steps with refraction_act and refraction_expect, filling the login form with the values "{{persona.username}}" and "{{persona.password}}" (Refraction puts the real ones in), then refraction_record_finish.
7. Call refraction_check_env with try_login: true. When it says ready, tell the user.
8. Offer the agent rule: it makes you re-run the affected flows after every feature. If the user wants it, call refraction_init with add_agent_rule: true and the file they choose ("CLAUDE.md", "AGENTS.md" or "cursor").
9. Suggest the next step: propose three to five critical user flows from the code, as drafts with refraction_flow_save, show them to the user, and record the ones they approve.`;
}

export function verifyFeaturePrompt(feature?: string): string {
  const what = feature?.trim() ? `the feature "${feature.trim()}"` : 'a feature';
  return `You just implemented or changed ${what}. Before you tell the user you are done, check it with Refraction.

${RULES}

Steps:
1. Call refraction_flow_list with status "active" and pick the flows this change can affect. If you are not sure, run all active flows.
2. Call refraction_run with those flow ids (or without flow_ids for all of them).
3. For each flow, follow its next_step:
   - bug: the app no longer does what the flow expects. Fix the app and run again. Never change a flow's expectations to make it pass without asking the user.
   - outdated: the UI changed. Record the flow again with refraction_record_start (its approval still applies while its steps are unchanged).
   - env: not a test result. Tell the user what the reason says; change nothing.
   - flaky: tell the user it is unstable.
   - guardrail_blocked: tell the user what was stopped and ask whether it is intended.
   - unknown: tell the user the reason; do not guess.
4. If the change added something a user does, propose a flow for it with refraction_flow_save and show it to the user.
5. Tell the user the result in a sentence or two, and offer the report (refraction_report).`;
}

export function proposeFlowsPrompt(focus?: string): string {
  const scope = focus?.trim() ? ` Focus on: ${focus.trim()}.` : '';
  return `Propose user flows for Refraction to test, for the user to approve.${scope}

${RULES}

Steps:
1. Call refraction_explore (with the persona whose pages matter, if its login is recorded) to see the app's routes, forms and buttons. Risky controls are listed, never clicked.
2. Read the code behind those routes: the forms, their validation, what happens on success and on error, and who may do what.
3. Pick five to ten flows, the critical ones first: the paths that make the app useful or make money (sign-up and login are recorded separately as login flows), then the most used ones. Skip what refraction_flow_list already has.
4. For each flow write: the persona, a plain-language name, short steps a person would follow, and what they should see after the important steps. Take the expectations from the code and from what the user wants, not only from what the app shows today, so a bug is not written down as expected. Mark any step that deletes, pays or sends as risky: it needs the user's approval.
5. Save each one with refraction_flow_save. They are drafts.
6. Show the user the list in plain language, ask which to keep or change, change them with refraction_flow_save, and call refraction_flow_approve only for the ones the user confirms (with approved_risky_steps only where they agreed to the risky step).
7. Record the approved flows one by one with refraction_record_start.`;
}

const message = (text: string) => ({
  messages: [{ role: 'user' as const, content: { type: 'text' as const, text } }],
});

export function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    'setup',
    {
      title: 'Set up Refraction',
      description:
        'Set up UI testing for this project: test users, credentials, checks and the login flows.',
      argsSchema: z.object({
        personas: z.string().optional().describe('The test users, for example "admin, member"'),
      }),
    },
    ({ personas }) => message(setupPrompt(personas)),
  );
  server.registerPrompt(
    'propose-flows',
    {
      title: 'Propose flows with Refraction',
      description:
        'Explore the app, read the code, and propose the flows worth testing, as drafts for the user to approve.',
      argsSchema: z.object({
        focus: z
          .string()
          .optional()
          .describe('A part of the app to focus on, for example "billing"'),
      }),
    },
    ({ focus }) => message(proposeFlowsPrompt(focus)),
  );
  server.registerPrompt(
    'verify-feature',
    {
      title: 'Verify a feature with Refraction',
      description: 'After a change: run the affected flows and act on each result.',
      argsSchema: z.object({
        feature: z.string().optional().describe('What you just built or changed'),
      }),
    },
    ({ feature }) => message(verifyFeaturePrompt(feature)),
  );
}
