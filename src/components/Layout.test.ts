import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const harness = vi.hoisted(() => {
  vi.stubEnv('VITE_BANK_NAME', 'APEX');
  vi.stubEnv('VITE_BANK_LOGO_URL', '/environment-logo.svg');
  return {
  states: Array<unknown>(),
  cursor: 0,
  effects: Array<() => void>(),
  fetchProfile: vi.fn(),
  retryClicks: Array<() => void>(),
  };
});

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = harness.cursor++;
    if (!(index in harness.states)) {
      harness.states[index] = typeof initial === 'function' ? initial() : initial;
    }
    return [harness.states[index], (value: unknown) => {
      harness.states[index] = typeof value === 'function' ? value(harness.states[index]) : value;
    }];
  },
  useEffect: (effect: () => void) => { harness.effects.push(effect); },
}));
vi.mock('react/jsx-runtime', async (importOriginal) => {
  type RenderElement = (type: unknown, props: Record<string, unknown>, key?: string) => ReactElement;
  const original = await importOriginal<{ jsx: RenderElement; jsxs: RenderElement }>();
  const captureRetry = (renderElement: RenderElement): RenderElement => (type, props, key) => {
    if (type === 'button' && props['data-testid'] === 'bank-profile-retry') {
      const onClick = props.onClick;
      if (typeof onClick === 'function') harness.retryClicks.push(() => onClick());
    }
    return renderElement(type, props, key);
  };
  return { ...original, jsx: captureRetry(original.jsx), jsxs: captureRetry(original.jsxs) };
});
vi.mock('react/jsx-dev-runtime', async (importOriginal) => {
  type RenderElement = (
    type: unknown, props: Record<string, unknown>, key: string | undefined,
    isStaticChildren: boolean, source: unknown, self: unknown
  ) => ReactElement;
  const original = await importOriginal<{ jsxDEV: RenderElement }>();
  return {
    ...original,
    jsxDEV: (...args: Parameters<RenderElement>) => {
      const [type, props] = args;
      if (type === 'button' && props['data-testid'] === 'bank-profile-retry') {
        const onClick = props.onClick;
        if (typeof onClick === 'function') harness.retryClicks.push(() => onClick());
      }
      return original.jsxDEV(...args);
    },
  };
});
vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '/' }),
  // The bank logo is a link to the Dashboard: render it, so its logo and name are checked.
  Link: ({ to, children, ...rest }: { to: string; children?: unknown } & Record<string, unknown>) => createElement('a', { href: to, ...rest }, children as never),
  NavLink: () => null,
}));
vi.mock('../hooks/usePinned', () => ({ usePinned: () => ({ items: [], toggle: vi.fn() }) }));
vi.mock('../hooks/useRecentlyViewed', () => ({ useRecentlyViewed: () => ({ items: [] }) }));
vi.mock('./shell/NotificationsPanel', () => ({ NotificationsPanel: () => null }));
vi.mock('../auth/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('../hooks/useMediaQuery', () => ({ useMediaQuery: () => false }));
vi.mock('./CommandBar', () => ({ CommandBar: () => null, isCloseKey: (key: string) => key === 'Escape' }));
vi.mock('./SidebarLink', () => ({ SidebarLink: () => null }));
vi.mock('./feedback-widget', () => ({}));
vi.mock('../data/store', () => ({
  fetchBankProfile: harness.fetchProfile,
  getAllSync: () => [],
  getValue: (_key: string, fallback: unknown) => fallback,
  setValue: vi.fn(),
}));

import { Layout, closeOnEscape, listenForDismiss } from './Layout';

function render(collapsed = false): string {
  harness.cursor = 0;
  harness.effects = [];
  harness.retryClicks = [];
  return renderToStaticMarkup(createElement(Layout, { children: null, initialSidebarCollapsed: collapsed }));
}

async function load(): Promise<void> {
  const effect = harness.effects[0];
  if (!effect) throw new Error('Profile load effect was not registered');
  effect();
  await Promise.resolve();
}

beforeEach(() => {
  harness.states = [];
  harness.fetchProfile.mockReset();
});

describe('bank profile fallback and recovery', () => {
  it.each([undefined, null])('shows Harbor and Retry when bootstrap has no profile (%s)', async (profile) => {
    harness.fetchProfile.mockResolvedValue(profile);
    render();
    await load();
    const html = render();
    expect(html).toContain('role="alert"');
    expect(html).toContain('data-testid="bank-profile-retry"');
    expect(html).toContain('>Harbor CRM</span>');
    expect(html).toContain('data-bank-profile="default"');
    expect(html).not.toContain('APEX');
    expect(html).not.toContain('/environment-logo.svg');
  });

  it.each(['rejected', 'null'])('recovers through the rendered Retry control after a %s response', async (response) => {
    if (response === 'rejected') {
      harness.fetchProfile.mockRejectedValueOnce(new Error('Network unavailable'));
    } else {
      harness.fetchProfile.mockResolvedValueOnce(null);
    }
    render();
    await load();
    expect(render()).toContain('data-testid="bank-profile-error"');

    harness.fetchProfile.mockResolvedValueOnce({ name: 'Redfern Credit Union', logoUrl: null, color: null });
    const retry = harness.retryClicks[0];
    if (!retry) throw new Error('Rendered Retry button has no click handler');
    retry();
    expect(harness.fetchProfile).toHaveBeenCalledTimes(2);
    await Promise.resolve();
    const html = render();
    expect(harness.fetchProfile).toHaveBeenCalledTimes(2);
    expect(html).not.toContain('data-testid="bank-profile-error"');
    expect(html).toContain('>Redfern Credit Union</span>');
    expect(html).toContain('<span class="brand-logo" aria-hidden="true">R</span>');
    expect(html).toContain('data-bank-profile="default"');
  });

  it('shows the bank initial and keeps the name for screen readers when the sidebar is collapsed', async () => {
    harness.fetchProfile.mockResolvedValue({ name: 'Redfern Credit Union', logoUrl: null, color: null });
    render(true);
    await load();
    const html = render(true);
    expect(html).toContain('<span class="sr-only">Redfern Credit Union</span>');
    expect(html).toContain('<span class="brand-logo" aria-hidden="true">R</span>');
    expect(html).not.toContain('class="brand-name"');
  });

  it('closes the avatar menu and notifications panel on Escape, not on other keys', () => {
    const listeners = new Map<string, (e: never) => void>();
    const doc = {
      addEventListener: (type: string, fn: (e: never) => void) => { listeners.set(type, fn); },
      removeEventListener: (type: string) => { listeners.delete(type); },
    };
    const onClose = vi.fn();
    const stop = listenForDismiss(doc as unknown as Document, () => false, onClose);
    listeners.get('keydown')?.({ key: 'Enter' } as never);
    expect(onClose).not.toHaveBeenCalled();
    listeners.get('keydown')?.({ key: 'Escape' } as never);
    expect(onClose).toHaveBeenCalledTimes(1);
    stop();
    expect(listeners.size).toBe(0);
  });

  it.each(['Log out button in the avatar menu', 'Mark all read button in the notifications panel'])(
    'closes on Escape pressed with focus on the %s, even if the target stops propagation',
    (focused) => {
      const listeners: { type: string; fn: (e: never) => void; capture: unknown }[] = [];
      const doc = {
        addEventListener: (type: string, fn: (e: never) => void, capture?: unknown) => { listeners.push({ type, fn, capture }); },
        removeEventListener: (type: string, fn: (e: never) => void) => {
          listeners.splice(0, listeners.length, ...listeners.filter((l) => !(l.type === type && l.fn === fn)));
        },
      };
      const onClose = vi.fn();
      const stop = closeOnEscape(doc as unknown as Document, onClose);
      const press = (key: string) => {
        const event = { key, target: focused };
        listeners.filter((l) => l.type === 'keydown' && l.capture === true).forEach((l) => l.fn(event as never));
      };
      press('Tab');
      expect(onClose).not.toHaveBeenCalled();
      press('Escape');
      expect(onClose).toHaveBeenCalledTimes(1);
      stop();
      expect(listeners).toHaveLength(0);
    },
  );

  it('still closes on a click outside but not inside', () => {
    const listeners = new Map<string, (e: never) => void>();
    const doc = {
      addEventListener: (type: string, fn: (e: never) => void) => { listeners.set(type, fn); },
      removeEventListener: () => {},
    };
    const onClose = vi.fn();
    listenForDismiss(doc as unknown as Document, (target) => (target as unknown as string) === 'outside', onClose);
    listeners.get('mousedown')?.({ target: 'inside' } as never);
    expect(onClose).not.toHaveBeenCalled();
    listeners.get('mousedown')?.({ target: 'outside' } as never);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('uses the profile logo when supplied', async () => {
    harness.fetchProfile.mockResolvedValue({ name: 'Redfern', logoUrl: '/redfern.svg', color: '#1d3a6e' });
    render();
    await load();
    expect(render()).toContain('src="/redfern.svg"');
  });
});

it('gives the header search an explicit name while preserving its visible text', () => {
  const html = render();
  expect(html).toMatch(/<button[^>]*data-testid="global-search"[^>]*aria-label="Search leads, contacts, accounts"/);
  expect(html).toContain('<span>Search or jump to…</span>');
});

it('has no shared create button and keeps the profile menu out of the side menu', () => {
  const html = render();
  expect(html).not.toMatch(/>\s*New\s*</);
  const sidebar = html.slice(html.indexOf('data-testid="sidebar"'), html.indexOf('class="main-column"'));
  expect(sidebar).not.toContain('avatar');
  expect(html).toContain('data-testid="notifications-bell"');
});
