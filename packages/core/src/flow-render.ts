import type { FlowFile } from './flow-file';

/**
 * The flow in plain language, for the user to read before approving. Risky steps are called out
 * because approving them lets Refraction perform that step's risky action.
 */
export function renderForApproval(flow: FlowFile, riskySteps: readonly string[] = []): string {
  const risky = new Set(riskySteps);
  const lines = [
    `Flow: ${flow.name}`,
    `Persona: ${flow.persona}${flow.kind === 'login' ? ' (login flow: signs in with the test user)' : ''}`,
  ];
  if (flow.description) lines.push(flow.description);
  if (flow.preconditions.length) {
    lines.push('', 'Before it starts:', ...flow.preconditions.map((p) => `  - ${p}`));
  }
  lines.push('', 'Steps:');
  flow.steps.forEach((s, i) => {
    lines.push(`  ${i + 1}. ${s.do}${risky.has(s.id) ? '   [RISKY: you are allowing this]' : ''}`);
    for (const e of s.expect) lines.push(`       expect: ${e}`);
  });
  if (risky.size) {
    const listed = flow.steps.filter((s) => risky.has(s.id));
    lines.push(
      '',
      'Risky steps you are allowing. Refraction will perform the risky action in these steps only:',
      ...listed.map((s) => `  - ${s.do}`),
    );
  }
  return lines.join('\n');
}
