import { randomBytes } from 'node:crypto';
import {
  acceptedContent,
  CLIENT_CAPABILITIES_META_KEY,
  inputRequired,
  type McpServer,
} from '@modelcontextprotocol/server';
import { z } from 'zod';

/**
 * How the user confirms a flow (ADR-0021). Two paths:
 *
 *  1. elicitation: the host asks the user directly, so the agent's chat is not involved. Hosts speak
 *     two protocol eras: the 2025 push request (`elicitInput`) and the 2026-07-28 multi-round-trip
 *     result (`inputRequired`). `askUser` handles both.
 *  2. chat: when the host can't elicit, the tool hands the agent a one-time token and a text to show
 *     the user; the agent comes back with the token and the user's reply. This is an honor system,
 *     so the reply is stored with the approval.
 */

/** Form shown to the user. They must tick the box, so a bare "Accept" is not an approval. */
const CONFIRM_KEY = 'confirm';
const confirmSchema = z.object({
  [CONFIRM_KEY]: z.boolean().default(false).describe('I have read this flow and I approve it'),
});

export type UserDecision = 'approved' | 'declined';

/** What the tool handler should do next. */
export type AskResult =
  | { kind: 'unsupported' }
  | { kind: 'decision'; decision: UserDecision }
  /** 2026 era, first round: return `result` from the tool; the host calls again with the answer. */
  | { kind: 'input_required'; result: ReturnType<typeof inputRequired> };

/** The part of the tool handler context that elicitation needs. */
export interface ElicitContext {
  mcpReq: {
    envelope?: Record<string, unknown>;
    inputResponses?: Record<string, unknown>;
    elicitInput?: (params: {
      mode?: 'form';
      message: string;
      requestedSchema: unknown;
    }) => Promise<{ action: 'accept' | 'decline' | 'cancel'; content?: Record<string, unknown> }>;
  };
}

const FORM = {
  type: 'object',
  properties: {
    [CONFIRM_KEY]: {
      type: 'boolean',
      title: 'I have read this flow and I approve it',
      default: false,
    },
  },
  required: [CONFIRM_KEY],
} as const;

type Capabilities = { elicitation?: object } | undefined;

/** Which protocol era is this request in, and did the host declare elicitation? */
export function elicitationSupport(
  server: McpServer,
  ctx: ElicitContext,
): 'modern' | 'legacy' | 'none' {
  const envelope = ctx.mcpReq.envelope;
  if (envelope && Object.keys(envelope).length > 0) {
    const caps = envelope[CLIENT_CAPABILITIES_META_KEY] as Capabilities;
    return caps?.elicitation ? 'modern' : 'none';
  }
  return server.server.getClientCapabilities()?.elicitation ? 'legacy' : 'none';
}

/**
 * Ask the user to approve. `message` is the flow in plain language. Never throws for a host that
 * can't elicit: it returns `unsupported`, and the caller falls back to the chat path.
 */
export async function askUser(
  server: McpServer,
  ctx: ElicitContext,
  message: string,
): Promise<AskResult> {
  const support = elicitationSupport(server, ctx);
  if (support === 'none') return { kind: 'unsupported' };

  if (support === 'legacy') {
    if (!ctx.mcpReq.elicitInput) return { kind: 'unsupported' };
    const res = await ctx.mcpReq.elicitInput({ mode: 'form', message, requestedSchema: FORM });
    const approved = res.action === 'accept' && res.content?.[CONFIRM_KEY] === true;
    return { kind: 'decision', decision: approved ? 'approved' : 'declined' };
  }

  // 2026-07-28: the first call returns an input_required result; the host asks the user and calls
  // again with the answer in `inputResponses`.
  const responses = ctx.mcpReq.inputResponses;
  if (responses && CONFIRM_KEY in responses) {
    const answer = acceptedContent(responses, CONFIRM_KEY, confirmSchema);
    return { kind: 'decision', decision: answer?.[CONFIRM_KEY] === true ? 'approved' : 'declined' };
  }
  return {
    kind: 'input_required',
    result: inputRequired({
      inputRequests: {
        [CONFIRM_KEY]: inputRequired.elicit({ message, requestedSchema: confirmSchema }),
      },
    }),
  };
}

interface Pending {
  flowId: string;
  hash: string;
  riskySteps: string[];
  expiresAt: number;
}

export type RedeemResult = { ok: true } | { ok: false; reason: string };

/**
 * One-time tokens for the chat path. A token is bound to the flow's content hash and risky steps, so
 * an edit between the two calls, or a different set of risky steps, invalidates it.
 */
export class ApprovalTokens {
  private readonly pending = new Map<string, Pending>();

  constructor(
    private readonly ttlMs = 10 * 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  issue(flowId: string, hash: string, riskySteps: readonly string[]): string {
    const token = randomBytes(8).toString('hex');
    this.pending.set(token, {
      flowId,
      hash,
      riskySteps: [...new Set(riskySteps)].sort(),
      expiresAt: this.now() + this.ttlMs,
    });
    return token;
  }

  redeem(token: string, flowId: string, hash: string, riskySteps: readonly string[]): RedeemResult {
    const p = this.pending.get(token);
    // A token works once, whatever the outcome.
    this.pending.delete(token);
    if (!p) return { ok: false, reason: 'unknown or already used token' };
    if (this.now() > p.expiresAt) return { ok: false, reason: 'the token expired' };
    if (p.flowId !== flowId) return { ok: false, reason: 'the token is for another flow' };
    if (p.hash !== hash)
      return { ok: false, reason: 'the flow changed after the token was issued' };
    const want = [...new Set(riskySteps)].sort();
    if (want.length !== p.riskySteps.length || want.some((s, i) => s !== p.riskySteps[i])) {
      return { ok: false, reason: 'the risky steps differ from the ones shown to the user' };
    }
    return { ok: true };
  }
}
