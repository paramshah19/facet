import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { ConfirmDialog, Dialog } from './Dialog';
import { Menu } from './Menu';
import { ToastProvider, useToast } from './toast';

afterEach(cleanup);

describe('Menu', () => {
  function setup() {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(
      <Menu
        label="Actions"
        anchor={{ x: 10, y: 10 }}
        onClose={onClose}
        items={[
          { label: 'Open', onSelect: () => onSelect('open') },
          { label: 'Rename', onSelect: () => onSelect('rename') },
          { label: 'Disabled', disabled: true, onSelect: () => onSelect('disabled') },
          'separator',
          { label: 'Delete', danger: true, onSelect: () => onSelect('delete') },
        ]}
      />,
    );
    return { onSelect, onClose, menu: screen.getByRole('menu', { name: 'Actions' }) };
  }

  it('focuses the first item and moves with arrows, skipping disabled items and wrapping', () => {
    const { menu } = setup();
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Open' }));
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Rename' }));
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Delete' }));
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Open' }));
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Delete' }));
    fireEvent.keyDown(menu, { key: 'Home' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Open' }));
    fireEvent.keyDown(menu, { key: 'End' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Delete' }));
  });

  it('returns focus to the previously focused element when a point-anchored menu closes', () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    function Host() {
      const [open, setOpen] = useState(true);
      return open ? <Menu label="Actions" anchor={{ x: 5, y: 5 }} onClose={() => setOpen(false)} items={[{ label: 'Open', onSelect: () => {} }]} /> : null;
    }
    render(<Host />);
    const menu = screen.getByRole('menu', { name: 'Actions' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Open' }));
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('supports type-ahead', () => {
    const { menu } = setup();
    fireEvent.keyDown(menu, { key: 'r' });
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Rename' }));
  });

  it('closes on Escape and Tab, and selects on click', () => {
    const { menu, onClose, onSelect } = setup();
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(menu, { key: 'Tab' });
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    expect(onSelect).toHaveBeenCalledWith('rename');
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('closes on outside mousedown', () => {
    const { onClose } = setup();
    fireEvent.mouseDown(document.body);
    expect(onClose).toHaveBeenCalled();
  });
});

describe('Dialog', () => {
  it('traps focus, closes on Escape and restores focus to the opener', () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Opener</button>
          {open && (
            <Dialog title="Rename" onClose={() => setOpen(false)} footer={<button>Save</button>}>
              <input aria-label="Name" />
            </Dialog>
          )}
        </>
      );
    }
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Opener' });
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Rename' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const input = screen.getByRole('textbox', { name: 'Name' });
    expect(document.activeElement).toBe(input);
    // jsdom has no layout, so offsetParent is null; make every element "visible" for the trap.
    const spy = vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockReturnValue(document.body);
    const save = screen.getByRole('button', { name: 'Save' });
    save.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close dialog' }));
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(save);
    spy.mockRestore();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('ConfirmDialog runs the async action and closes', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    render(<ConfirmDialog title="Delete forever?" message="Gone." confirmLabel="Delete forever" onConfirm={onConfirm} onClose={onClose} />);
    const btn = screen.getByRole('button', { name: 'Delete forever' });
    expect(document.activeElement).toBe(btn);
    await act(async () => fireEvent.click(btn));
    expect(onConfirm).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('ConfirmDialog stays open when the action fails', async () => {
    const onConfirm = vi.fn().mockRejectedValue(new Error('nope'));
    const onClose = vi.fn();
    render(<ConfirmDialog title="Delete?" message="x" confirmLabel="Delete" onConfirm={onConfirm} onClose={onClose} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Delete' })));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Delete' })).toHaveProperty('disabled', false);
  });
});

describe('toasts', () => {
  it('shows and auto-dismisses messages, with an action button', () => {
    vi.useFakeTimers();
    const undo = vi.fn();
    function Btn() {
      const t = useToast();
      return (
        <>
          <button onClick={() => t.show('Moved to trash', { label: 'Undo', run: undo })}>go</button>
          <button onClick={() => t.error('Could not rename')}>fail</button>
        </>
      );
    }
    render(
      <ToastProvider>
        <Btn />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText('go'));
    expect(screen.getByRole('status').textContent).toContain('Moved to trash');
    fireEvent.click(screen.getByText('fail'));
    expect(screen.getByRole('alert').textContent).toContain('Could not rename');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(undo).toHaveBeenCalled();
    expect(screen.queryByText('Moved to trash')).toBeNull();
    act(() => vi.advanceTimersByTime(6500));
    expect(screen.queryByText('Could not rename')).toBeNull();
    vi.useRealTimers();
  });
});
