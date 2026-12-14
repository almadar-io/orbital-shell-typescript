// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { bridgeBootLoader } from '../loader-bridge';

const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 0));

function loader(text: string): HTMLElement {
  const el = document.createElement('div');
  el.setAttribute('data-orb-loader', '');
  el.innerHTML = `<style>[data-orb-loader]{}</style><p>${text}</p>`;
  return el;
}

describe('bridgeBootLoader', () => {
  let stop: () => void = () => undefined;
  afterEach(() => { stop(); document.body.innerHTML = ''; });

  it('keeps a copy of the leaving page loader until the next page loader mounts', async () => {
    const slot = document.createElement('div');
    document.body.append(slot);
    const en = loader('Hi');
    slot.append(en);
    stop = bridgeBootLoader(document.body);
    en.remove();
    await settle();
    const bridged = document.querySelectorAll('[data-orb-loader-bridge]');
    expect(bridged).toHaveLength(1);
    expect(bridged[0]?.textContent).toContain('Hi');
    expect(bridged[0]?.querySelector('style')).not.toBeNull();
    expect(bridged[0]?.getAttribute('dir')).toBe('auto');
    slot.append(loader('مرحبًا'));
    await settle();
    expect(document.querySelectorAll('[data-orb-loader-bridge]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-orb-loader]')).toHaveLength(1);
  });

  it('control: a loader replaced in the same change leaves no copy behind', async () => {
    const slot = document.createElement('div');
    document.body.append(slot);
    slot.append(loader('Hi'));
    stop = bridgeBootLoader(document.body);
    slot.replaceChildren(loader('Bok'));
    await settle();
    expect(document.querySelectorAll('[data-orb-loader-bridge]')).toHaveLength(0);
  });

  it('control: removing something that is not a loader keeps nothing', async () => {
    const other = document.createElement('main');
    document.body.append(other);
    stop = bridgeBootLoader(document.body);
    other.remove();
    await settle();
    expect(document.querySelectorAll('[data-orb-loader-bridge]')).toHaveLength(0);
  });

  it('control: a page loader leaving while another live loader stays keeps no copy', async () => {
    const a = loader('A');
    const b = loader('B');
    document.body.append(a, b);
    stop = bridgeBootLoader(document.body);
    a.remove();
    await settle();
    expect(document.querySelectorAll('[data-orb-loader-bridge]')).toHaveLength(0);
  });

  it('a shell page that arrives settled (the sign-in page) drops the copy', async () => {
    const slot = document.createElement('div');
    document.body.append(slot);
    const home = loader('Hi');
    slot.append(home);
    stop = bridgeBootLoader(document.body);
    home.remove();
    await settle();
    expect(document.querySelectorAll('[data-orb-loader-bridge]')).toHaveLength(1);
    const login = document.createElement('main');
    login.setAttribute('data-orb-settled', '');
    document.body.append(login);
    await settle();
    expect(document.querySelectorAll('[data-orb-loader-bridge]')).toHaveLength(0);
  });

  it('control: a loader leaving once a settled page is already there keeps no copy', async () => {
    const slot = document.createElement('div');
    const login = document.createElement('main');
    login.setAttribute('data-orb-settled', '');
    document.body.append(slot, login);
    const home = loader('Hi');
    slot.append(home);
    stop = bridgeBootLoader(document.body);
    home.remove();
    await settle();
    expect(document.querySelectorAll('[data-orb-loader-bridge]')).toHaveLength(0);
  });

  it('control: an unsettled element arriving keeps the copy', async () => {
    const slot = document.createElement('div');
    document.body.append(slot);
    const home = loader('Hi');
    slot.append(home);
    stop = bridgeBootLoader(document.body);
    home.remove();
    await settle();
    document.body.append(document.createElement('main'));
    await settle();
    expect(document.querySelectorAll('[data-orb-loader-bridge]')).toHaveLength(1);
  });

  it('a stopped bridge removes its copy and copies nothing more', async () => {
    const slot = document.createElement('div');
    document.body.append(slot);
    const en = loader('Hi');
    slot.append(en);
    stop = bridgeBootLoader(document.body);
    en.remove();
    await settle();
    stop();
    expect(document.querySelectorAll('[data-orb-loader-bridge]')).toHaveLength(0);
    const again = loader('Again');
    slot.append(again);
    again.remove();
    await settle();
    expect(document.querySelectorAll('[data-orb-loader-bridge]')).toHaveLength(0);
  });
  it('keeps the loader a box-served page carries as static HTML until the live loader mounts', async () => {
    const staticCopy = document.createElement('div');
    staticCopy.setAttribute('data-orb-boot-static', '');
    staticCopy.append(loader('Hi'));
    document.body.append(staticCopy);
    const slot = document.createElement('div');
    document.body.append(slot);
    stop = bridgeBootLoader(document.body);
    await settle();
    expect(document.querySelectorAll('[data-orb-boot-static]')).toHaveLength(1);
    slot.append(loader('Hi'));
    await settle();
    expect(document.querySelectorAll('[data-orb-boot-static]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-orb-loader]')).toHaveLength(1);
  });

  it('the static loader leaves too when a settled page arrives without a loader', async () => {
    const staticCopy = document.createElement('div');
    staticCopy.setAttribute('data-orb-boot-static', '');
    staticCopy.append(loader('Hi'));
    document.body.append(staticCopy);
    stop = bridgeBootLoader(document.body);
    const settled = document.createElement('main');
    settled.setAttribute('data-orb-settled', '');
    document.body.append(settled);
    await settle();
    expect(document.querySelectorAll('[data-orb-boot-static]')).toHaveLength(0);
  });
});
