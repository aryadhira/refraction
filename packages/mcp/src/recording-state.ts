import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildRecording, loadProjectEnv, Session } from '@refraction/browser';
import {
  authStatePath,
  specFileName,
  type WrittenFiles,
  writeFlowFiles,
} from '@refraction/codegen';
import { type Config, type Flow, FlowSchema, loadConfig, loginFlowId } from '@refraction/core';
import { type RunResult, runFlows } from '@refraction/runner';

export const projectDir = () => process.env.REFRACTION_PROJECT_DIR ?? process.cwd();

/** Tests and CI force headless with REFRACTION_HEADLESS=1. */
const forceHeadless = () => process.env.REFRACTION_HEADLESS === '1';

interface Active {
  flow: Flow;
  config: Config;
  session: Session;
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

  async start(flowInput: unknown): Promise<{ flow: Flow; snapshot: string; url: string }> {
    if (this.active) {
      throw new Error(
        `Already recording "${this.active.flow.id}". Call refraction_record_finish or refraction_record_abort first.`,
      );
    }
    const dir = projectDir();
    const config = await loadConfig(dir);
    const flow = FlowSchema.parse(flowInput);
    if (!config.personas[flow.persona]) {
      throw new Error(
        `Unknown persona "${flow.persona}". Configured: ${Object.keys(config.personas).join(', ')}`,
      );
    }
    let storageState: string | undefined;
    if (flow.kind === 'flow') {
      storageState = join(dir, authStatePath(flow.persona));
      if (!existsSync(storageState)) {
        throw new Error(
          `Persona "${flow.persona}" is not logged in yet. Record the login flow "${loginFlowId(flow.persona)}" (kind "login") first.`,
        );
      }
    }
    loadProjectEnv(dir);
    const session = await Session.launch({
      baseURL: config.base_url,
      persona: flow.persona,
      headed: config.browser.headed_record && !forceHeadless(),
      testIdAttribute: config.browser.test_id_attribute,
      storageState,
    });
    this.active = { flow, config, session };
    return { flow, snapshot: await session.snapshot(), url: session.page.url() };
  }

  async finish(): Promise<{ files: WrittenFiles; replay: RunResult }> {
    const { flow, config, session } = this.current;
    const recording = buildRecording({
      flow,
      baseURL: config.base_url,
      testIdAttribute: config.browser.test_id_attribute,
      entries: session.entries,
    });
    if (recording.entries.length === 0) throw new Error('Nothing was recorded yet.');
    await this.abort();
    const dir = projectDir();
    const files = await writeFlowFiles(dir, recording);
    // Replay once, headless, through Playwright itself (no LLM on the run path).
    const replay = await runFlows({ projectDir: dir, files: [specFileName(recording)] });
    return { files, replay };
  }

  async abort(): Promise<void> {
    const active = this.active;
    this.active = undefined;
    await active?.session.close();
  }
}
