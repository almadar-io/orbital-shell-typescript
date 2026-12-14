import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { Menu, type MenuItem } from '../Menu';
import { Drawer } from '../Drawer';
import { Modal } from '../Modal';
import { EventBusProvider } from '../../../../core';

const ITEMS: MenuItem[] = [{ id: 'a', label: 'Alpha' }];
const DRAWER_LAYER = 60;
const MODAL_LAYER = 1000;

const zOf = (el: HTMLElement): number => {
  const match = el.className.match(/z-\[(\d+)\]/);
  return match ? Number(match[1]) : 0;
};

const openMenu = (): HTMLElement => {
  act(() => { fireEvent.click(screen.getByRole('button', { name: 'More' })); });
  return screen.getByRole('menu');
};

describe('Menu layering', () => {
  it('control: the overlay layers it must clear are the drawer z-60 and the modal z-1000', () => {
    render(
      <EventBusProvider debug={false}>
        <Drawer isOpen onClose={() => undefined} title="D"><div data-testid="d" /></Drawer>
      </EventBusProvider>,
    );
    expect(zOf(screen.getByTestId('d').closest('.fixed') as HTMLElement)).toBe(DRAWER_LAYER);
  });

  it('control: an uncontained modal draws at z-1000', () => {
    render(
      <EventBusProvider debug={false}>
        <Modal isOpen title="M"><div data-testid="m" /></Modal>
      </EventBusProvider>,
    );
    expect(zOf(screen.getByTestId('m').closest('.fixed') as HTMLElement)).toBe(MODAL_LAYER);
  });

  it('a menu opened inside a drawer stacks above the drawer', () => {
    render(
      <EventBusProvider debug={false}>
        <Drawer isOpen onClose={() => undefined} title="D"><Menu trigger={<button>More</button>} items={ITEMS} /></Drawer>
      </EventBusProvider>,
    );
    expect(zOf(openMenu())).toBeGreaterThan(DRAWER_LAYER);
  });

  it('a menu opened inside a modal stacks above the modal', () => {
    render(
      <EventBusProvider debug={false}>
        <Modal isOpen title="M"><Menu trigger={<button>More</button>} items={ITEMS} /></Modal>
      </EventBusProvider>,
    );
    expect(zOf(openMenu())).toBeGreaterThan(MODAL_LAYER);
  });
});
