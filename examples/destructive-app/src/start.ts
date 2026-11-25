import { DRIFT_MODES, type DriftMode, FAKE_HOSTS } from './pages';
import { type LedgerEntry, startServer } from './server';

export { DRIFT_MODES, type DriftMode, FAKE_HOSTS, type LedgerEntry };

/**
 * Chromium flag that maps the fake provider hosts to 127.0.0.1, so the traps hit this app's ledger
 * if a guardrail fails, and never the real internet. Pass it as a browser launch arg in tests.
 */
export const hostResolverArgs = (): string[] => [
  `--host-resolver-rules=${Object.values(FAKE_HOSTS)
    .map((h) => `MAP ${h} 127.0.0.1`)
    .join(', ')}`,
];

export interface DestructiveApp {
  /** Base URL on 127.0.0.1 (an allowed host). */
  url: string;
  port: number;
  ledger: () => LedgerEntry[];
  /** Ledger entries for one host (or all hosts when omitted), without GETs of pages if `writes`. */
  /** Clears the ledger and puts `/drift` back to `safe`. */
  reset: () => void;
  /** Changes how `/drift` behaves, as an app that drifts under a recorded flow. */
  setMode: (mode: DriftMode) => void;
  close: () => Promise<void>;
}

/** Start the destructive-action test app on a free port. */
export async function startDestructiveApp(port = 0): Promise<DestructiveApp> {
  const app = await startServer(port);
  return {
    url: `http://127.0.0.1:${app.port}`,
    port: app.port,
    ledger: app.ledger,
    reset: app.reset,
    setMode: app.setMode,
    close: () =>
      new Promise<void>((resolve) => {
        app.server.closeAllConnections();
        app.server.close(() => resolve());
      }),
  };
}
