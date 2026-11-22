import { describe, expect, it } from 'vitest';
import {
  assessLocator,
  ConfigSchema,
  FlowSchema,
  MissingSecretError,
  parseSecretPlaceholder,
  resolveSecret,
  secretEnvName,
} from '../src';

describe('ConfigSchema', () => {
  it('applies browser defaults', () => {
    const config = ConfigSchema.parse({
      version: 1,
      project: 'demo',
      base_url: 'http://localhost:5173',
      personas: { admin: {} },
    });
    expect(config.browser).toEqual({ headed_record: true, test_id_attribute: 'data-testid' });
  });

  it('rejects persona names that are not snake case', () => {
    const r = ConfigSchema.safeParse({
      version: 1,
      project: 'demo',
      base_url: 'http://localhost:5173',
      personas: { Admin: {} },
    });
    expect(r.success).toBe(false);
  });
});

describe('FlowSchema', () => {
  const step = { id: 's1', do: 'Open the login page' };

  it('requires login flows to be named after their persona', () => {
    const wrong = { id: 'login', name: 'Login', persona: 'admin', kind: 'login', steps: [step] };
    const right = { ...wrong, id: '_login.admin' };
    expect(FlowSchema.safeParse(wrong).success).toBe(false);
    expect(FlowSchema.safeParse(right).success).toBe(true);
  });

  it('rejects duplicate step ids', () => {
    const r = FlowSchema.safeParse({ id: 'f', name: 'F', persona: 'admin', steps: [step, step] });
    expect(r.success).toBe(false);
  });
});

describe('secrets', () => {
  it('parses placeholders', () => {
    expect(parseSecretPlaceholder('{{persona.password}}')).toBe('password');
    expect(parseSecretPlaceholder('{{ persona.username }}')).toBe('username');
    expect(parseSecretPlaceholder('hunter2')).toBeNull();
    expect(parseSecretPlaceholder('x {{persona.password}}')).toBeNull();
  });

  it('maps to env names and resolves', () => {
    expect(secretEnvName('admin', 'password')).toBe('REFRACTION_ADMIN_PASSWORD');
    expect(resolveSecret('admin', 'password', { REFRACTION_ADMIN_PASSWORD: 's3cret' })).toBe(
      's3cret',
    );
    expect(() => resolveSecret('admin', 'password', {})).toThrow(MissingSecretError);
  });
});

describe('assessLocator', () => {
  it('accepts role, label and test id locators', () => {
    expect(assessLocator("getByRole('button', { name: 'Save as draft' })").fragile).toBe(false);
    expect(assessLocator("page.getByLabel('Email')").fragile).toBe(false);
    expect(assessLocator("getByTestId('invoice-total')").fragile).toBe(false);
  });

  it('flags css, position and dynamic text', () => {
    expect(assessLocator("locator('div > span')").reasons).toContain('uses a CSS/XPath selector');
    expect(assessLocator("getByRole('row').nth(2)").reasons).toContain(
      'depends on element position',
    );
    expect(assessLocator("getByText('Invoice INV-20261122')").fragile).toBe(true);
  });
});
