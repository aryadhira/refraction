import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import { type Config, ConfigSchema } from './config';

export const CONFIG_PATH = '.refraction/config.yaml';

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

/** Load and validate `.refraction/config.yaml` from a project. */
export async function loadConfig(projectDir: string): Promise<Config> {
  const file = join(projectDir, CONFIG_PATH);
  if (!existsSync(file)) {
    throw new ConfigError(
      `No ${CONFIG_PATH} in ${projectDir}. Create it with base_url and personas.`,
    );
  }
  const result = ConfigSchema.safeParse(parse(await readFile(file, 'utf8')));
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new ConfigError(`Invalid ${CONFIG_PATH}:\n- ${issues.join('\n- ')}`);
  }
  return result.data;
}
