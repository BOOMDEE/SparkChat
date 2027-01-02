import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MessageMarkdown } from './MessageMarkdown.js';

describe('chat Markdown security', () => {
  const render = (body: string) => renderToStaticMarkup(createElement(MessageMarkdown, {
    body,
    locale: 'en-US',
    onDownload: () => {},
  }));

  afterEach(() => vi.unstubAllGlobals());

  it('does not render raw HTML, scripts, or inline event handlers', () => {
    const markup = render('<script>alert(1)</script>\n\n<img src=x onerror="alert(1)" />');
    expect(markup).not.toContain('<script');
    expect(markup).not.toContain('<img');
    expect(markup).not.toContain('onerror=');
  });

  it('rejects executable URL schemes and preserves safe external-link protections', () => {
    const markup = render('[javascript](javascript:alert%281%29)\n\n[data](data:text/html,hi)\n\n[site](https://example.test/path)');
    expect(markup).not.toMatch(/href="(?:javascript|data):/i);
    expect(markup).toContain('<a href="https://example.test/path" target="_blank" rel="noopener noreferrer">site</a>');
  });

  it('preserves local and encrypted attachment links without opening a new tab', () => {
    vi.stubGlobal('window', { location: { origin: 'https://example.test' } });
    const id = 'a'.repeat(32);
    const encrypted = `/api/media/${id}#sc-e2ee=v1.${'A'.repeat(43)}.${'B'.repeat(16)}.dGVzdC50eHQ`;
    const local = render(`file</api/media/${id}?name=hello.txt>`);
    const sealed = render(`file<${encrypted}>`);
    expect(local).toContain(`class="file-chip" href="/api/media/${id}?name=hello.txt"`);
    expect(sealed).toContain(`class="file-chip" href="${encrypted}"`);
    expect(sealed).toContain('test.txt</a>');
    expect(local + sealed).not.toContain('target="_blank"');
  });

  it('keeps remote HTTP files as protected external links and rejects unsafe schemes', () => {
    vi.stubGlobal('window', { location: { origin: 'https://example.test' } });
    const markup = render('file<https://files.example.test/a.txt>\n\nfile<javascript:alert(1)>');
    expect(markup).toContain('href="https://files.example.test/a.txt" target="_blank" rel="noopener noreferrer"');
    expect(markup).not.toMatch(/href="javascript:/i);
  });
});
