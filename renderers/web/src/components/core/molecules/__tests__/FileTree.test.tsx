/**
 * FileTree Component Tests — `items` mode reorder seam.
 *
 * jsdom has neither DragEvent nor DataTransfer, so both are polyfilled below:
 * DragEventPolyfill extends MouseEvent (for clientX/clientY support), and a
 * minimal DataTransferPolyfill instance is shared across the dragStart/drop
 * pair to carry the ALMADAR_DND_MIME payload the way a real drag operation
 * would. Row rects are mocked per test (thirds math needs real geometry).
 */
import React from 'react';
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { FileTree, type FileTreeItem } from '../FileTree';

class DataTransferPolyfill {
  private store = new Map<string, string>();
  dropEffect = 'none';
  effectAllowed = 'uninitialized';
  setData(format: string, value: string) {
    this.store.set(format, value);
  }
  getData(format: string) {
    return this.store.get(format) ?? '';
  }
  get types() {
    return Array.from(this.store.keys());
  }
}

class DragEventPolyfill extends MouseEvent {}

beforeAll(() => {
  if (typeof Element.prototype.scrollIntoView !== 'function') {
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, writable: true, value: () => undefined });
  }
  if (typeof window.DragEvent === 'undefined') {
    Object.defineProperty(window, 'DragEvent', {
      configurable: true,
      writable: true,
      value: DragEventPolyfill,
    });
  }
});

const items: FileTreeItem[] = [
  { id: 'root1', label: 'Root 1' },
  { id: 'root2', label: 'Root 2' },
  { id: 'child1', label: 'Child 1', parentId: 'root1' },
  { id: 'child2', label: 'Child 2', parentId: 'root1' },
];

/** Mocks the given row's rect: top=0, height=30 (thirds at 10 and 20). */
function mockRowRect(row: HTMLElement) {
  row.getBoundingClientRect = () => ({
    top: 0,
    left: 0,
    right: 200,
    bottom: 30,
    width: 200,
    height: 30,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
}

function getRow(label: string): HTMLElement {
  return screen.getByText(label).closest('[role="treeitem"]') as HTMLElement;
}

function drag(sourceLabel: string, targetLabel: string, clientY: number) {
  const dataTransfer = new DataTransferPolyfill();
  const source = getRow(sourceLabel);
  const target = getRow(targetLabel);
  mockRowRect(target);

  fireEvent.dragStart(source, { dataTransfer });
  fireEvent.dragOver(target, { dataTransfer });
  fireEvent.drop(target, { dataTransfer, clientX: 0, clientY });
}

describe('FileTree reorder (items mode)', () => {
  it('drops in the top third: reorders before the target, within the same parent', () => {
    const onNodeReorder = vi.fn();
    render(<FileTree items={items} onNodeReorder={onNodeReorder} />);

    drag('Child 2', 'Child 1', 5);

    expect(onNodeReorder).toHaveBeenCalledWith('child2', 'root1', 0);
  });

  it('drops in the bottom third: reorders after the target, within the same parent', () => {
    const onNodeReorder = vi.fn();
    render(<FileTree items={items} onNodeReorder={onNodeReorder} />);

    drag('Child 1', 'Child 2', 25);

    expect(onNodeReorder).toHaveBeenCalledWith('child1', 'root1', 2);
  });

  it('drops in the middle third: moves into the target as its last child', () => {
    const onNodeReorder = vi.fn();
    render(<FileTree items={items} onNodeReorder={onNodeReorder} />);

    drag('Root 2', 'Root 1', 15);

    expect(onNodeReorder).toHaveBeenCalledWith('root2', 'root1', 2);
  });

  it('drops at the root level: newParentId is null', () => {
    const onNodeReorder = vi.fn();
    render(<FileTree items={items} onNodeReorder={onNodeReorder} />);

    drag('Child 1', 'Root 2', 5);

    expect(onNodeReorder).toHaveBeenCalledWith('child1', null, 1);
  });

  it('is presence-gated: rows are not draggable when onNodeReorder is absent', () => {
    render(<FileTree items={items} />);
    const row = getRow('Root 1');
    expect(row.getAttribute('draggable')).toBe('false');
  });

  it('rows are draggable when onNodeReorder is provided', () => {
    render(<FileTree items={items} onNodeReorder={vi.fn()} />);
    const row = getRow('Root 1');
    expect(row.getAttribute('draggable')).toBe('true');
  });
});

describe('FileTree — a file nests the files derived from it (a `.lolo` source over its `.orb`)', () => {
  const tree = [{
    name: 'orbitals', path: 'orbitals', type: 'dir' as const,
    children: [
      { name: 'Note.lolo', path: 'orbitals/Note.lolo', type: 'file' as const, note: 'generated', children: [{ name: 'Note.orb', path: 'orbitals/Note.orb', type: 'file' as const }] },
      { name: 'Plain.orb', path: 'orbitals/Plain.orb', type: 'file' as const },
    ],
  }];

  it('clicking the source opens it; its toggle shows the derived file, which opens too', () => {
    const onFileSelect = vi.fn();
    render(<FileTree tree={tree} onFileSelect={onFileSelect} />);
    fireEvent.click(screen.getByText('Note.lolo'));
    expect(onFileSelect).toHaveBeenLastCalledWith('orbitals/Note.lolo');
    expect(screen.queryByText('Note.orb')).toBeNull();
    fireEvent.click(screen.getByTestId('file-tree-toggle-orbitals/Note.lolo'));
    fireEvent.click(screen.getByText('Note.orb'));
    expect(onFileSelect).toHaveBeenLastCalledWith('orbitals/Note.orb');
    expect(screen.getByText('generated')).toBeTruthy();
  });

  it('control: a file with no derived files has no toggle; a directory still toggles on click', () => {
    const onFileSelect = vi.fn();
    render(<FileTree tree={tree} onFileSelect={onFileSelect} />);
    expect(screen.queryByTestId('file-tree-toggle-orbitals/Plain.orb')).toBeNull();
    fireEvent.click(screen.getByText('orbitals'));
    expect(screen.queryByText('Plain.orb')).toBeNull();
    expect(onFileSelect).not.toHaveBeenCalled();
  });

  it("edge: the derived file's toggle doesn't open the source", () => {
    const onFileSelect = vi.fn();
    render(<FileTree tree={tree} onFileSelect={onFileSelect} />);
    fireEvent.click(screen.getByTestId('file-tree-toggle-orbitals/Note.lolo'));
    fireEvent.click(screen.getByTestId('file-tree-toggle-orbitals/Note.lolo'));
    expect(onFileSelect).not.toHaveBeenCalled();
    expect(screen.queryByText('Note.orb')).toBeNull();
  });
});

describe('FileTree — children loaded on expand (onNodeExpand)', () => {
  const lolo = { name: 'Note.lolo', path: 'orbitals/Note.lolo', type: 'file' as const, expandable: true };

  it('an expandable node with no children yet shows a toggle; expanding it asks for them once', () => {
    const onNodeExpand = vi.fn();
    const { rerender } = render(<FileTree tree={[lolo]} onNodeExpand={onNodeExpand} />);
    fireEvent.click(screen.getByTestId('file-tree-toggle-orbitals/Note.lolo'));
    expect(onNodeExpand).toHaveBeenCalledTimes(1);
    expect(onNodeExpand).toHaveBeenCalledWith('orbitals/Note.lolo');
    rerender(<FileTree tree={[{ ...lolo, children: [{ name: 'AppShell → std-app-layout', path: 'behavior:std-app-layout', type: 'file', note: 'std' }] }]} onNodeExpand={onNodeExpand} />);
    expect(screen.getByText('AppShell → std-app-layout')).toBeTruthy();
    fireEvent.click(screen.getByTestId('file-tree-toggle-orbitals/Note.lolo'));
    expect(onNodeExpand).toHaveBeenCalledTimes(1);
  });

  it('control: a file with neither children nor expandable has no toggle and reports nothing', () => {
    const onNodeExpand = vi.fn();
    render(<FileTree tree={[{ name: 'notes.md', path: 'notes.md', type: 'file' }]} onNodeExpand={onNodeExpand} />);
    expect(screen.queryByTestId('file-tree-toggle-notes.md')).toBeNull();
    expect(onNodeExpand).not.toHaveBeenCalled();
  });
});

describe('FileTree — expandedPaths (reveal)', () => {
  const lolo = { name: 'Note.lolo', path: 'orbitals/Note.lolo', type: 'file' as const, expandable: true };

  it('a path listed later is expanded, asking for its children once', () => {
    const onNodeExpand = vi.fn();
    const { rerender } = render(<FileTree tree={[lolo]} onNodeExpand={onNodeExpand} />);
    expect(onNodeExpand).not.toHaveBeenCalled();
    rerender(<FileTree tree={[lolo]} onNodeExpand={onNodeExpand} expandedPaths={['orbitals/Note.lolo']} />);
    expect(onNodeExpand).toHaveBeenCalledTimes(1);
    rerender(<FileTree tree={[{ ...lolo, children: [{ name: 'AppShell → std-app-layout', path: 'behavior:std-app-layout', type: 'file' }] }]} onNodeExpand={onNodeExpand} expandedPaths={['orbitals/Note.lolo']} />);
    expect(screen.getByText('AppShell → std-app-layout')).toBeTruthy();
    expect(onNodeExpand).toHaveBeenCalledTimes(1);
  });

  it('control: without expandedPaths nothing is expanded or asked for', () => {
    const onNodeExpand = vi.fn();
    render(<FileTree tree={[{ ...lolo, children: [{ name: 'Note.orb', path: 'orbitals/Note.orb', type: 'file' }] }]} onNodeExpand={onNodeExpand} />);
    expect(screen.queryByText('Note.orb')).toBeNull();
    expect(onNodeExpand).not.toHaveBeenCalled();
  });
});

describe('FileTree — expandedPaths in items mode', () => {
  const pkg: FileTreeItem = { id: 'pkg', label: 'Package' };
  const topic: FileTreeItem = { id: 'pkg dev', label: 'dev', parentId: 'pkg' };
  const leaf: FileTreeItem = { id: 'pkg/std-x', label: 'std-x', parentId: 'pkg dev' };

  it('a listed node opens, also when its children arrive after it was listed', () => {
    const { rerender } = render(<FileTree items={[pkg, topic]} selectedId="pkg dev" onNodeSelect={() => {}} expandedPaths={['pkg dev']} />);
    rerender(<FileTree items={[pkg, topic, leaf]} selectedId="pkg dev" onNodeSelect={() => {}} expandedPaths={['pkg dev']} />);
    expect(screen.getByText('std-x')).toBeTruthy();
  });

  it('control: an unlisted, unselected-ancestor node stays closed', () => {
    render(<FileTree items={[pkg, topic, leaf]} selectedId="pkg dev" onNodeSelect={() => {}} />);
    expect(screen.queryByText('std-x')).toBeNull();
  });

  it('edge: the chevron still folds a listed node', () => {
    render(<FileTree items={[pkg, topic, leaf]} selectedId="pkg dev" onNodeSelect={() => {}} expandedPaths={['pkg dev']} />);
    const row = screen.getByText('dev').closest('[role="treeitem"]');
    const chevron = row?.querySelector('[aria-label]');
    if (!chevron) throw new Error('no chevron on the topic row');
    fireEvent.click(chevron);
    expect(screen.queryByText('std-x')).toBeNull();
  });
});

describe('FileTree — folds owned by the caller (onNodeToggle)', () => {
  const pkg: FileTreeItem = { id: 'pkg', label: 'Package' };
  const topic: FileTreeItem = { id: 'pkg dev', label: 'dev', parentId: 'pkg' };
  const leaf: FileTreeItem = { id: 'pkg/std-x', label: 'std-x', parentId: 'pkg dev' };
  const rowOf = (text: string) => {
    const row = screen.getByText(text).closest('[role="treeitem"]');
    if (!row) throw new Error(`no row for ${text}`);
    return row;
  };

  it('a folder row click asks to fold it open and selects nothing', () => {
    const onNodeToggle = vi.fn();
    const onNodeSelect = vi.fn();
    render(<FileTree items={[pkg, topic, leaf]} onNodeSelect={onNodeSelect} onNodeToggle={onNodeToggle} expandedPaths={['pkg']} />);
    fireEvent.click(rowOf('dev'));
    expect(onNodeToggle).toHaveBeenCalledWith('pkg dev', true);
    expect(onNodeSelect).not.toHaveBeenCalled();
    expect(screen.queryByText('std-x')).toBeNull();
  });

  it('an open folder row click asks to close it', () => {
    const onNodeToggle = vi.fn();
    render(<FileTree items={[pkg, topic, leaf]} onNodeSelect={() => {}} onNodeToggle={onNodeToggle} expandedPaths={['pkg', 'pkg dev']} />);
    fireEvent.click(rowOf('dev'));
    expect(onNodeToggle).toHaveBeenCalledWith('pkg dev', false);
    expect(screen.getByText('std-x')).toBeTruthy();
  });

  it('the chevron asks the same way', () => {
    const onNodeToggle = vi.fn();
    render(<FileTree items={[pkg, topic, leaf]} onNodeSelect={() => {}} onNodeToggle={onNodeToggle} expandedPaths={['pkg']} />);
    const chevron = rowOf('Package').querySelector('[aria-label]');
    if (!chevron) throw new Error('no chevron on the package row');
    fireEvent.click(chevron);
    expect(onNodeToggle).toHaveBeenCalledWith('pkg', false);
  });

  it('control: a leaf row click selects and folds nothing', () => {
    const onNodeToggle = vi.fn();
    const onNodeSelect = vi.fn();
    render(<FileTree items={[pkg, topic, leaf]} onNodeSelect={onNodeSelect} onNodeToggle={onNodeToggle} expandedPaths={['pkg', 'pkg dev']} />);
    fireEvent.click(rowOf('std-x'));
    expect(onNodeSelect).toHaveBeenCalledWith('pkg/std-x');
    expect(onNodeToggle).not.toHaveBeenCalled();
  });

  it('control: without onNodeToggle a folder row click still selects it', () => {
    const onNodeSelect = vi.fn();
    render(<FileTree items={[pkg, topic, leaf]} onNodeSelect={onNodeSelect} />);
    fireEvent.click(rowOf('dev'));
    expect(onNodeSelect).toHaveBeenCalledWith('pkg dev');
  });

  it('edge: an unlisted root and the selection\'s unlisted ancestor stay closed', () => {
    render(<FileTree items={[pkg, topic, leaf]} selectedId="pkg/std-x" onNodeSelect={() => {}} onNodeToggle={() => {}} expandedPaths={[]} />);
    expect(screen.queryByText('dev')).toBeNull();
    expect(screen.queryByText('std-x')).toBeNull();
  });

  it('edge: a remount with the same expandedPaths shows the same folds', () => {
    const props = { items: [pkg, topic, leaf], onNodeSelect: () => {}, onNodeToggle: () => {}, expandedPaths: ['pkg'] };
    const first = render(<FileTree {...props} />);
    expect(screen.getByText('dev')).toBeTruthy();
    expect(screen.queryByText('std-x')).toBeNull();
    first.unmount();
    render(<FileTree {...props} />);
    expect(screen.getByText('dev')).toBeTruthy();
    expect(screen.queryByText('std-x')).toBeNull();
  });
  it('selecting a row scrolls only the tree pane and never the page', () => {
    const intoView = vi.spyOn(Element.prototype, 'scrollIntoView');
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    render(<FileTree items={[pkg, topic, leaf]} selectedId="pkg dev" onNodeSelect={() => {}} expandedPaths={['pkg dev']} />);
    expect(intoView).not.toHaveBeenCalled();
    expect(scrollTo).not.toHaveBeenCalled();
    expect(window.scrollY).toBe(0);
    intoView.mockRestore();
    scrollTo.mockRestore();
  });
});
