import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * FEAT-02a: the designed email templates in `templates/letter/` (the "Letter"
 * design; source: the Get It Done transactional-emails canvas). Use the files
 * as they are: change them in the design, then copy them here unchanged.
 * nest-cli.json copies them into dist, so the same relative path works from
 * src (tests, start:dev) and dist (Render).
 *
 * Placeholders are plain `{{name}}`: no logic, helpers or partials.
 */
export type TemplateName = 'reset-password' | 'password-changed';

const DIR = join(__dirname, 'templates', 'letter');
const cache = new Map<string, string>();

function load(file: string): string {
  let t = cache.get(file);
  if (t === undefined) {
    t = readFileSync(join(DIR, file), 'utf8');
    cache.set(file, t);
  }
  return t;
}

const escapeHtml = (s: string): string =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );

/**
 * Replaces every `{{name}}`. HTML values are escaped, text values are not.
 * Throws if the template names a value that was not given, or if any `{{`
 * is left after filling, so a broken template fails loudly instead of
 * reaching an inbox.
 */
export function fill(
  template: string,
  values: Record<string, string>,
  mode: 'html' | 'text',
): string {
  const out = template.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => {
    if (!(key in values))
      throw new Error(`mail template: no value for {{${key}}}`);
    return mode === 'html' ? escapeHtml(values[key]) : values[key];
  });
  if (out.includes('{{')) throw new Error('mail template: unfilled {{ left');
  return out;
}

export function renderTemplate(
  name: TemplateName,
  values: Record<string, string>,
): { html: string; text: string } {
  return {
    html: fill(load(`${name}.html`), values, 'html'),
    text: fill(load(`${name}.txt`), values, 'text'),
  };
}
