import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { t } from '../i18n.js';
import { Button, DotBorderButton, Field, NavButton } from './ui.js';

describe('shared client UI', () => {
  it('defaults shared buttons to non-submit behavior', () => {
    const markup = renderToStaticMarkup(createElement(Button, null, 'Cancel'));
    expect(markup).toContain('type="button"');
  });

  it('keeps the dot-border adaptation as a native accessible button', () => {
    const markup = renderToStaticMarkup(createElement(DotBorderButton, { type: 'submit', disabled: true, children: 'Continue' }));
    expect(markup).toContain('<button type="submit" disabled="" class="dot-border-button focus-ring');
    expect(markup).toContain('>Continue</button>');
    expect(markup.match(/aria-hidden="true"/g)?.length).toBe(8);
  });

  it('does not let decorative dots or lines intercept pointer input', () => {
    const markup = renderToStaticMarkup(createElement(DotBorderButton, { children: 'Continue' }));
    expect(markup.match(/aria-hidden="true" style="pointer-events:none"/g)?.length).toBe(8);
  });

  it('associates helper text with its form field', () => {
    const markup = renderToStaticMarkup(createElement(Field, {
      label: 'Password',
      helpText: 'At least 12 characters.',
      helpTextId: 'password-hint',
    }));
    expect(markup).toContain('aria-describedby="password-hint"');
    expect(markup).toContain('<small id="password-hint">At least 12 characters.</small>');
  });

  it('marks the selected navigation item as the current page', () => {
    const markup = renderToStaticMarkup(createElement(NavButton, {
      icon: createElement('span', { 'aria-hidden': 'true' }, 'S'),
      label: 'Chats',
      active: true,
      onClick: () => {},
    }));
    expect(markup).toContain('aria-current="page"');
  });

  it('provides bilingual accessible theme and navigation labels', () => {
    expect(t('navigationLabel', 'zh-CN')).toBe('主导航');
    expect(t('navigationLabel', 'en-US')).toBe('Main Navigation');
    expect(t('switchToDark', 'zh-CN')).toBe('切换到深色模式');
    expect(t('switchToDark', 'en-US')).toBe('Switch to Dark Mode');
    expect(t('signIn', 'en-US')).toBe('Sign In');
    expect(t('acceptFriendRequest', 'en-US')).toBe('Accept Friend Request');
    expect(t('acceptGroupInvite', 'en-US')).toBe('Accept Group Invitation');
  });
});
