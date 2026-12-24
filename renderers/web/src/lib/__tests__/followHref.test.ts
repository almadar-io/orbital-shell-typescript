import { describe, it, expect, vi, afterEach } from 'vitest';
import { followHref } from '../../core';
import type { NavStackApi } from '../../core';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { createElement } from 'react';
import type React from 'react';
import { useNavStack, NavStackProvider, EventBusProvider } from '../../core';
import { FeatureCard } from '../../components/core/molecules/FeatureCard';
import { DocSearch } from '../../components/core/molecules/DocSearch';

afterEach(() => vi.restoreAllMocks());

describe('followHref', () => {
  it('loads a path when no nav stack is mounted', () => {
    const assign = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign });
    const { result } = renderHook(() => useNavStack());
    followHref('/pricing', result.current);
    expect(assign).toHaveBeenCalledWith('/pricing');
  });

  it('control: a real nav stack handles the path in-app', () => {
    const assign = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign });
    const goTo = vi.fn();
    const api: NavStackApi = { entries: [], canGoBack: false, back: vi.fn(), goTo, setCurrentLabel: vi.fn(), registerNavItems: vi.fn() };
    followHref('/pricing', api);
    expect(goTo).toHaveBeenCalledWith('/pricing');
    expect(assign).not.toHaveBeenCalled();
  });

  it('hands an absolute URL to the nav stack: the kernel says whether it leaves the app', () => {
    const assign = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign });
    const goTo = vi.fn();
    const api: NavStackApi = { entries: [], canGoBack: false, back: vi.fn(), goTo, setCurrentLabel: vi.fn(), registerNavItems: vi.fn() };
    followHref('https://example.com/x', api);
    expect(goTo).toHaveBeenCalledWith('https://example.com/x');
    expect(assign).not.toHaveBeenCalled();
  });

  it('control: an absolute URL with no nav stack is loaded by the browser', () => {
    const assign = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign });
    const { result } = renderHook(() => useNavStack());
    followHref('https://example.com/x', result.current);
    expect(assign).toHaveBeenCalledWith('https://example.com/x');
  });
});

function mountUnderNavStack(ui: React.ReactElement) {
  const navigate = vi.fn();
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  const location = { ...window.location, href: 'http://localhost/start', assign: vi.fn() };
  vi.spyOn(window, 'location', 'get').mockReturnValue(location);
  render(createElement(EventBusProvider, { debug: false, children: createElement(NavStackProvider, { trail: [], back: () => undefined, navLabel: () => undefined, navItems: () => undefined, navigate, children: ui }) }));
  return { navigate, open, location };
}

describe('components that open a link', () => {
  afterEach(() => vi.useRealTimers());

  it('a FeatureCard link button hands an app path to the nav stack', () => {
    const { navigate, open } = mountUnderNavStack(createElement(FeatureCard, { title: 'T', description: 'D', href: '/pricing', linkLabel: 'Go' }));
    fireEvent.click(screen.getByRole('button', { name: 'Go' }));
    expect(navigate).toHaveBeenCalledWith('/pricing');
    expect(open).not.toHaveBeenCalled();
  });

  it('a pressed interactive FeatureCard hands an app path to the nav stack', () => {
    const { navigate, open } = mountUnderNavStack(createElement(FeatureCard, { title: 'T', description: 'D', href: '/pricing', variant: 'interactive' }));
    fireEvent.click(screen.getByText('T'));
    expect(navigate).toHaveBeenCalledWith('/pricing');
    expect(open).not.toHaveBeenCalled();
  });

  it('a chosen DocSearch result goes to the nav stack and does not load the page', () => {
    vi.useFakeTimers();
    const onSearch = () => [{ title: 'Guide', href: '/docs/guide' }];
    const { navigate, location } = mountUnderNavStack(createElement(DocSearch, { onSearch, placeholder: 'Find' }));
    fireEvent.change(screen.getByPlaceholderText('Find'), { target: { value: 'gui' } });
    act(() => { vi.runAllTimers(); });
    fireEvent.click(screen.getByText('Guide'));
    expect(navigate).toHaveBeenCalledWith('/docs/guide');
    expect(location.href).toBe('http://localhost/start');
    expect(location.assign).not.toHaveBeenCalled();
  });
});
