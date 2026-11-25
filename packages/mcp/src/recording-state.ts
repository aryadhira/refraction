import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildRecording, loadProjectEnv, Session } from '@refraction/browser';
import { authStatePath, type WrittenFiles, writeFlowFiles } from '@refraction/codegen';
import {
  assertBaseUrlAllowed,
  type Config,
  canRecord,
  contentHash,
  effectiveStatus,
  type Flow,
  type FlowFile,
  type FlowRunResult,
  FlowSchema,
  type FlowStatus,
  guardrailWarnings,
  loadConfig,
  loginFlowId,
  type RiskyAction,
  readFlow,
  recordFinished,
  resolveGuardrails,
  writeFlow,
} from '@refraction/core';
import { resetForRecording } from './reset';
import { executeRun } from './runs';

export const projectDir = () => process.env.REFRACTION_PROJECT_DIR ?? process.cwd();

/** Tests and CI force headless with REFRACTION_HEADLESS=1. */
const forceHeadless = () => process.env.REFRACTION_HEADLESS === '1';

interface Active {
  /** The flow file as it was when recording started. */
  file: FlowFile;
  /** The flow as recorded (the snapshot stored in the recording). */
  flow: Flow;
  config: Config;
  session: Session;
}

export interface StartResult {
  file: FlowFile;
  snapshot: string;
  url: string;
  warnings: string[];
}

/** The replay that ends a recording, from the same run machinery as refraction_run. */
export interface Replay {
  ok: boolean;
  run_id: string;
  class: FlowRunResult['class'];
  reason: string;
  failing_step?: FlowRunResult['failing_step'];
  expected?: string;
  received?: string;
  evidence: FlowRunResult['evidence'];
  /** The run's HTML report, relative to the project. */
  report?: string;
}

export interface FinishResult {
  files: WrittenFiles;
  replay: Replay;
  guardrail: ReturnType<Session['log']['summary']>;
  /** The flow's status after this recording. */
  flowStatus: FlowStatus;
  /** Risky actions that were performed under the user's approval, for the user to review. */
  riskyActions: RiskyAction[];
  note?: string;
}

/** One recording at a time per MCP server (one agent, one browser). */
export class Recorder {
  private active: Active | undefined;

  get current(): Active {
    if (!this.active) {
      throw new Error('No recording in progress. Call refraction_record_start first.');
    }
    return this.active;
  }

  /** Start recording an approved flow (ADR-0021). The flow is read from its file, never from the agent. */
  async start(flowId: string): Promise<StartResult> {
    if (this.active) {
      throw new Error(
        `Already recording "${this.active.flow.id}". Call refraction_record_finish or refraction_record_abort first.`,
      );
    }
    const dir = projectDir();
    const config = await loadConfig(dir);
    const file = await readFlow(dir, flowId);
    if (!file) {
      throw new Error(
        `No flow "${flowId}". Save it with refraction_flow_save and get it approved first.`,
      );
    }
    const can = canRecord(file);
    if (!can.ok) throw new Error(can.reason);
    if (!config.personas[file.persona]) {
      throw new Error(
        `Unknown persona "${file.persona}". Configured: ${Object.keys(config.personas).join(', ')}`,
      );
    }
    let storageState: string | undefined;
    if (file.kind === 'flow') {
      storageState = join(dir, authStatePath(file.persona));
      if (!existsSync(storageState)) {
        throw new Error(
          `Persona "${file.persona}" is not logged in yet. Record the login flow "${loginFlowId(file.persona)}" (kind "login") first.`,
        );
      }
    }
    // Layer 1: never start on a host that isn't allowed (Session checks again).
    const guardrails = resolveGuardrails(config);
    assertBaseUrlAllowed(config.base_url, guardrails);
    // A recording changes data too: start from the state every run starts from, so the replay that
    // ends it (which resets first) checks the same thing. Login flows don't change data.
    if (file.kind === 'flow') await resetForRecording(dir, config.reset_command);
    loadProjectEnv(dir);
    const session = await Session.launch({
      guardrails,
      baseURL: config.base_url,
      persona: file.persona,
      headed: config.browser.headed_record && !forceHeadless(),
      testIdAttribute: config.browser.test_id_attribute,
      storageState,
      // Only a hash-valid approval gets here, so these are steps the user approved.
      approvedRiskySteps: file.approval?.approved_risky_steps ?? [],
    });
    const flow = FlowSchema.parse({
      id: file.id,
      name: file.name,
      persona: file.persona,
      kind: file.kind,
      steps: file.steps,
    });
    this.active = { file, flow, config, session };
    return {
      file,
      snapshot: await session.snapshot(),
      url: session.page.url(),
      warnings: guardrailWarnings(guardrails),
    };
  }

  async finish(): Promise<FinishResult> {
    const { file, flow, config, session } = this.current;
    const guardrail = session.log.summary();
    const riskyActions = [...session.riskyActions];
    const recording = buildRecording({
      flow,
      flowHash: contentHash(file),
      riskyActions,
      baseURL: config.base_url,
      testIdAttribute: config.browser.test_id_attribute,
      entries: session.entries,
    });
    if (recording.entries.length === 0) throw new Error('Nothing was recorded yet.');
    await this.abort();
    const dir = projectDir();
    const files = await writeFlowFiles(dir, recording);
    // Replay once, headless, through Playwright itself (no LLM on the run path), guarded and
    // classified like any run. Only a clean pass makes the flow active.
    const run = await executeRun(dir, { flows: [file], trigger: 'record' });
    const mine = run.record.flows.find((f) => f.flow_id === file.id);
    const replay: Replay = {
      ok: mine?.class === 'passed',
      run_id: run.record.run_id,
      class: mine?.class ?? 'unknown',
      reason: mine?.reason ?? 'The replay produced no result.',
      ...(mine?.failing_step ? { failing_step: mine.failing_step } : {}),
      ...(mine?.expected ? { expected: mine.expected } : {}),
      ...(mine?.received ? { received: mine.received } : {}),
      evidence: mine?.evidence ?? {},
      ...(run.report ? { report: run.report.path } : {}),
    };

    // Move the flow forward, unless it was edited while the agent was recording: this recording
    // belongs to the text the user approved, not to a newer one.
    const latest = await readFlow(dir, file.id).catch(() => undefined);
    if (!latest || contentHash(latest) !== contentHash(file)) {
      return {
        files,
        replay,
        guardrail,
        riskyActions,
        flowStatus: latest ? effectiveStatus(latest).status : 'draft',
        note: 'The flow was edited or removed while recording, so its status was not changed. Get the new version approved and record again.',
      };
    }
    const next = recordFinished(latest, replay.ok);
    await writeFlow(dir, next);
    return { files, replay, guardrail, riskyActions, flowStatus: next.status };
  }

  /**
   * Every action belongs to a step of the approved flow. An unknown step id would escape the
   * approval (and have no text in the spec), so it is an error.
   */
  checkStep(stepId: string): void {
    const { flow } = this.current;
    if (!flow.steps.some((s) => s.id === stepId)) {
      throw new Error(
        `Unknown step "${stepId}" for flow "${flow.id}". Steps: ${flow.steps.map((s) => s.id).join(', ')}.`,
      );
    }
  }

  async abort(): Promise<void> {
    const active = this.active;
    this.active = undefined;
    await active?.session.close();
  }
}
