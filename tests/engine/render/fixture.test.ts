import { describe, expect, it } from 'vitest';
import {
  FIXTURE_EMAIL,
  renderFixture,
} from '../../../src/engine/render/fixture';

describe('renderFixture', () => {
  it('renders the fixed email to HTML', async () => {
    const { html } = await renderFixture();

    expect(html.startsWith('<!DOCTYPE html')).toBe(true);
    expect(html).toContain('lang="en"');
    expect(html).toContain(FIXTURE_EMAIL.heading);
    expect(html).toContain(FIXTURE_EMAIL.preview);
    expect(html).toContain(`href="${FIXTURE_EMAIL.buttonHref}"`);
    expect(html).toContain('mso-padding-alt');
  });

  it('renders the fixed email to plain text', async () => {
    const { text } = await renderFixture();

    expect(text).toContain(FIXTURE_EMAIL.heading.toUpperCase());
    expect(text).toContain(FIXTURE_EMAIL.body);
    expect(text).toContain(
      `${FIXTURE_EMAIL.buttonLabel} ${FIXTURE_EMAIL.buttonHref}`,
    );
    expect(text).not.toContain('<');
  });

  it('gives the same output on each run', async () => {
    const first = await renderFixture();
    const second = await renderFixture();

    expect(second).toEqual(first);
  });
});
