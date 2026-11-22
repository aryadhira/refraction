export interface LocatorQuality {
  fragile: boolean;
  reasons: string[];
}

/**
 * Quality check on a normalized Playwright locator (ADR-0017). It does not generate locators;
 * it flags results that are likely to break when the UI changes.
 */
export function assessLocator(code: string): LocatorQuality {
  const reasons = new Set<string>();
  const body = code.replace(/^page\./, '');

  if (/^locator\(/.test(body) || /\.locator\(/.test(body)) {
    reasons.add('uses a CSS/XPath selector');
  }
  if (/\.(nth\(|first\(\)|last\(\))/.test(body)) {
    reasons.add('depends on element position');
  }
  for (const m of body.matchAll(/getByText\((['"`])(.*?)\1/g)) {
    const text = m[2] ?? '';
    if (text.length > 40) reasons.add('matches a long text');
    if (/\d{3,}/.test(text)) reasons.add('matches text with numbers that may change');
  }
  for (const m of body.matchAll(/name:\s*(['"`])(.*?)\1/g)) {
    if (/\d{3,}/.test(m[2] ?? '')) reasons.add('accessible name contains numbers that may change');
  }
  return { fragile: reasons.size > 0, reasons: [...reasons] };
}
