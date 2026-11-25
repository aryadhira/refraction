import type { Evidence, FlowRunResult, RunClass, RunRecord } from '@refraction/core';

/**
 * One static, self-contained HTML file per run (ADR-0027). It has no scripts and no network, a
 * Content-Security-Policy that forbids both, and **every** piece of text that came from the app,
 * Playwright or a flow goes through `esc`. Screenshots are embedded only for flows that did not
 * pass, under a size cap.
 */

export const REPORT_IMAGE_CAP_BYTES = 8 * 1024 * 1024;

export interface ReportFlowInfo {
  name: string;
  steps: { id: string; do: string; expect: string[] }[];
}

export interface ReportInput {
  run: RunRecord;
  projectName?: string;
  /** The plain-language flows, by id. */
  flows: ReadonlyMap<string, ReportFlowInfo>;
  /** Evidence of each flow's last attempt, by flow id. */
  evidence: ReadonlyMap<string, Evidence>;
  /** Base64 of a screenshot, given its path relative to the run folder. Read only when needed. */
  image: (relativePath: string) => string | undefined;
  /** Where the run folder is, relative to the project: for the trace command. */
  runDir: string;
  maxImageBytes?: number;
}

export interface RenderedReport {
  html: string;
  imagesEmbedded: number;
  imagesOmitted: number;
}

export function esc(value: unknown): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const CLASS_STYLE: Record<RunClass, { label: string; fg: string; bg: string; what: string }> = {
  passed: { label: 'passed', fg: '#1a7f37', bg: '#dafbe1', what: 'Every step passed.' },
  bug: {
    label: 'bug',
    fg: '#cf222e',
    bg: '#ffebe9',
    what: 'The app no longer does what the flow expects.',
  },
  outdated: {
    label: 'outdated',
    fg: '#9a6700',
    bg: '#fff8c5',
    what: 'The UI changed; the flow must be recorded again.',
  },
  env: {
    label: 'env',
    fg: '#57606a',
    bg: '#eaeef2',
    what: 'Not a test result: something around the app is not working.',
  },
  flaky: { label: 'flaky', fg: '#bc4c00', bg: '#fff1e5', what: 'It failed, then passed on retry.' },
  guardrail_blocked: {
    label: 'guardrail blocked',
    fg: '#8b3fc4',
    bg: '#f5ebfc',
    what: 'A safety rule stopped an action.',
  },
  unknown: {
    label: 'unknown',
    fg: '#57606a',
    bg: '#eaeef2',
    what: 'Refraction could not tell what happened.',
  },
};

/** Most important first. */
const SEVERITY: RunClass[] = [
  'guardrail_blocked',
  'bug',
  'outdated',
  'env',
  'unknown',
  'flaky',
  'passed',
];

const CSS = `
:root{color-scheme:light}
*{box-sizing:border-box}
body{margin:0;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1f2328;background:#f6f8fa}
header{background:#1e1024;color:#fff;padding:20px 24px;border-bottom:4px solid #e046c8}
header h1{margin:0 0 4px;font-size:20px}
header p{margin:0;color:#e9d5f2;font-size:13px}
main{max-width:920px;margin:0 auto;padding:20px 16px 40px}
.counts{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 20px;padding:0;list-style:none}
.badge{display:inline-block;border-radius:999px;padding:2px 10px;font-weight:600;font-size:13px;border:1px solid currentColor}
.card{background:#fff;border:1px solid #d0d7de;border-radius:8px;margin:0 0 16px;padding:16px}
.card h2{margin:0 0 6px;font-size:17px}
.card .reason{margin:6px 0 10px}
.meta{color:#57606a;font-size:13px}
pre{margin:6px 0;padding:8px 10px;background:#f6f8fa;border:1px solid #d0d7de;border-radius:6px;white-space:pre-wrap;word-break:break-word;font:13px ui-monospace,SFMono-Regular,Menlo,monospace}
ol.steps{margin:10px 0;padding-left:22px}
ol.steps li{margin:4px 0}
.st{font-weight:600;font-size:12px;margin-right:6px;text-transform:uppercase}
.st-passed{color:#1a7f37}.st-failed{color:#cf222e}.st-notreached{color:#57606a}
.expect{display:block;color:#57606a;font-size:13px}
details{margin:6px 0}summary{cursor:pointer;color:#0969da}
img{max-width:100%;border:1px solid #d0d7de;border-radius:6px;margin-top:6px}
h3{font-size:14px;margin:12px 0 4px}
ul.list{margin:4px 0;padding-left:20px}
footer{max-width:920px;margin:0 auto;padding:0 16px 32px;color:#57606a;font-size:12px}
`;

function stepRows(flow: FlowRunResult, info: ReportFlowInfo | undefined, ev: Evidence | undefined) {
  const status = new Map((ev?.steps ?? []).map((s) => [s.id, s]));
  const base =
    info?.steps ??
    (ev?.steps ?? []).map((s) => ({ id: s.id, do: s.title, expect: [] as string[] }));
  return base.map((s) => {
    const got = status.get(s.id);
    const state = got ? got.status : 'notreached';
    return {
      id: s.id,
      text: s.do,
      expect: s.expect,
      state,
      screenshot: got?.screenshot,
      failing: flow.failing_step?.id === s.id,
    };
  });
}

/** Decide which screenshots to embed: the failing step's of every flow first, then the rest. */
function chooseImages(input: ReportInput, flows: FlowRunResult[], cap: number) {
  const chosen = new Map<string, string>(); // relative path -> base64
  let bytes = 0;
  let omitted = 0;
  const candidates: { path: string; failing: boolean }[] = [];
  for (const f of flows) {
    if (f.class === 'passed') continue;
    const rows = stepRows(f, input.flows.get(f.flow_id), input.evidence.get(f.flow_id));
    for (const r of rows)
      if (r.screenshot) candidates.push({ path: r.screenshot, failing: r.failing });
  }
  const ordered = [...candidates.filter((c) => c.failing), ...candidates.filter((c) => !c.failing)];
  for (const c of ordered) {
    if (chosen.has(c.path)) continue;
    const data = input.image(c.path);
    if (data === undefined) continue;
    if (bytes + data.length > cap) {
      omitted++;
      continue;
    }
    bytes += data.length;
    chosen.set(c.path, data);
  }
  return { chosen, omitted };
}

function card(
  flow: FlowRunResult,
  input: ReportInput,
  images: Map<string, string>,
  omittedForFlow: boolean,
) {
  const style = CLASS_STYLE[flow.class];
  const info = input.flows.get(flow.flow_id);
  const ev = input.evidence.get(flow.flow_id);
  const rows = stepRows(flow, info, ev);
  const out: string[] = [];
  out.push(`<section class="card" id="flow-${esc(flow.flow_id)}">`);
  out.push(
    `<h2>${esc(info?.name ?? flow.name ?? flow.flow_id)} <span class="badge" style="color:${style.fg};background:${style.bg}">${esc(style.label)}</span></h2>`,
  );
  out.push(
    `<div class="meta">${esc(flow.flow_id)}${flow.persona ? ` · persona ${esc(flow.persona)}` : ''} · ${esc(flow.attempts)} attempt${flow.attempts === 1 ? '' : 's'} · ${esc(Math.round(flow.duration_ms) / 1000)} s</div>`,
  );
  out.push(`<p class="reason">${esc(flow.reason)}</p>`);
  if (flow.failing_step) {
    out.push(
      `<div><strong>Failed at step ${esc(flow.failing_step.id)}:</strong> ${esc(flow.failing_step.title)}</div>`,
    );
  }
  if (flow.expected !== undefined || flow.received !== undefined) {
    out.push(
      `<pre>${flow.expected !== undefined ? `Expected: ${esc(flow.expected)}` : ''}${flow.expected !== undefined && flow.received !== undefined ? '\n' : ''}${flow.received !== undefined ? `Received: ${esc(flow.received)}` : ''}</pre>`,
    );
  }
  if (rows.length) {
    out.push('<h3>Steps</h3><ol class="steps">');
    for (const r of rows) {
      const word = r.state === 'notreached' ? 'not reached' : r.state;
      out.push(
        `<li><span class="st st-${esc(r.state)}">${esc(word)}</span>${esc(r.text)}${r.expect.map((e) => `<span class="expect">expects: ${esc(e)}</span>`).join('')}`,
      );
      const data = r.screenshot ? images.get(r.screenshot) : undefined;
      if (data) {
        out.push(
          `<details${r.failing ? ' open' : ''}><summary>Screenshot after step ${esc(r.id)}</summary><img alt="Screenshot after step ${esc(r.id)}" src="data:image/jpeg;base64,${data}"></details>`,
        );
      }
      out.push('</li>');
    }
    out.push('</ol>');
  }
  if (omittedForFlow) {
    out.push(
      `<p class="meta">Some screenshots are not embedded because the report is size-limited. They are in ${esc(input.runDir)}/evidence/${esc(flow.flow_id)}/.</p>`,
    );
  }
  if (flow.guardrail.length) {
    out.push('<h3>Guardrail</h3><ul class="list">');
    for (const g of flow.guardrail)
      out.push(`<li>${esc(g.outcome)}: ${esc(g.target)} (${esc(g.reason)})</li>`);
    out.push('</ul>');
  }
  if (flow.notes.length) {
    out.push('<h3>Also noticed</h3><ul class="list">');
    for (const n of flow.notes.slice(0, 10)) out.push(`<li>${esc(n)}</li>`);
    out.push('</ul>');
  }
  const consoleLines = (ev?.console ?? []).slice(0, 10);
  if (flow.class !== 'passed' && consoleLines.length) {
    out.push('<h3>Browser console</h3><ul class="list">');
    for (const c of consoleLines) out.push(`<li>${esc(c.type)}: ${esc(c.text)}</li>`);
    out.push('</ul>');
  }
  const failed = (ev?.failed_requests ?? []).slice(0, 10);
  if (flow.class !== 'passed' && failed.length) {
    out.push('<h3>Failed requests</h3><ul class="list">');
    for (const r of failed) out.push(`<li>${esc(r.method)} ${esc(r.url)}: ${esc(r.failure)}</li>`);
    out.push('</ul>');
  }
  if (flow.evidence.trace) {
    out.push(
      `<h3>Trace</h3><pre>npx playwright show-trace ${esc(`${input.runDir}/${flow.evidence.trace}`)}</pre>`,
    );
  }
  out.push('</section>');
  return out.join('\n');
}

export function renderReport(input: ReportInput): RenderedReport {
  const { run } = input;
  const cap = input.maxImageBytes ?? REPORT_IMAGE_CAP_BYTES;
  const flows = [...run.flows].sort(
    (a, b) =>
      SEVERITY.indexOf(a.class) - SEVERITY.indexOf(b.class) || a.flow_id.localeCompare(b.flow_id),
  );
  const { chosen, omitted } = chooseImages(input, flows, cap);

  const counts = SEVERITY.filter((c) => (run.summary[c] ?? 0) > 0)
    .map((c) => {
      const s = CLASS_STYLE[c];
      return `<li><span class="badge" style="color:${s.fg};background:${s.bg}">${esc(run.summary[c])} ${esc(s.label)}</span></li>`;
    })
    .join('');

  const withShots = new Set<string>();
  for (const f of flows) {
    const rows = stepRows(f, input.flows.get(f.flow_id), input.evidence.get(f.flow_id));
    if (rows.some((r) => r.screenshot && !chosen.has(r.screenshot) && f.class !== 'passed'))
      withShots.add(f.flow_id);
  }

  const body = [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>Refraction run ${esc(run.run_id)}</title>`,
    `<style>${CSS}</style></head><body>`,
    `<header><h1>Refraction${input.projectName ? `: ${esc(input.projectName)}` : ''}</h1>`,
    `<p>Run ${esc(run.run_id)} · ${esc(run.started_at)} · ${esc(Math.round(run.duration_ms / 100) / 10)} s · ${esc(run.base_url)}</p></header>`,
    '<main>',
    run.flows.length === 0
      ? '<p>No flow was run.</p>'
      : `<ul class="counts">${counts || '<li><span class="badge" style="color:#57606a">no results</span></li>'}</ul>`,
    !run.preflight.ok
      ? `<div class="card"><strong>The dev server was not reachable.</strong> ${esc(run.preflight.error ?? '')}</div>`
      : '',
    run.reset && !run.reset.ok
      ? `<div class="card"><strong>The reset command failed.</strong><pre>${esc(run.reset.output_tail ?? '')}</pre></div>`
      : '',
    ...flows.map((f) => card(f, input, chosen, withShots.has(f.flow_id))),
    '</main>',
    `<footer>${omitted ? `${esc(omitted)} screenshot${omitted === 1 ? '' : 's'} left out to keep this file small. ` : ''}Generated by Refraction from ${esc(input.runDir)}/run.json. Passing flows show no screenshots; they are in ${esc(input.runDir)}/evidence/.</footer>`,
    '</body></html>',
  ].join('\n');

  return { html: body, imagesEmbedded: chosen.size, imagesOmitted: omitted };
}
