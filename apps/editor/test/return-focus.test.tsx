import { useState, type ReactNode } from 'react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Modal } from '../src/views/ui/Modal';
import { ContextMenu } from '../src/views/ui/ContextMenu';
import { Tooltip } from '../src/views/ui/Tooltip';
import { useDialogs } from '../src/views/ui/Dialogs';

/** A button that opens a dialog, the way every caller does it. */
function Opener({ name = 'Edit', children, onClose }: { name?: string; children?: ReactNode; onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        {name}
      </button>
      {open && (
        <Modal
          title={`${name} dialog`}
          onClose={() => {
            setOpen(false);
            onClose?.();
          }}
        >
          {children ?? <p>hi</p>}
        </Modal>
      )}
    </>
  );
}
/** What a person does: the control has focus when it is activated. */
const press = (name: string): HTMLElement => {
  const el = screen.getByRole('button', { name });
  el.focus();
  fireEvent.click(el);
  return el;
};
/**
 * The dialog has FINISHED closing. Its panel leaves the page a moment before React runs the dialog's cleanup, which is
 * what puts the focus back: a check in between failed on a busy machine. The same cleanup releases the page's scroll
 * lock, after the focus. (With another dialog still open the lock stays, so those tests wait for the focus itself.)
 */
const gone = (name: string) =>
  waitFor(() => {
    expect(screen.queryByRole('dialog', { name })).toBeNull();
    expect(document.body.style.overflow === 'hidden').toBe(screen.queryByRole('dialog') !== null);
  });

describe('keyboard focus after an overlay closes', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('goes back to the button that opened the dialog, however it is closed', async () => {
    render(<Opener />);
    for (const close of [() => fireEvent.click(screen.getByRole('button', { name: 'Close' })), () => fireEvent.keyDown(document, { key: 'Escape' })]) {
      const opener = press('Edit');
      expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
      close();
      await gone('Edit dialog');
      expect(opener).toHaveFocus();
    }
  });

  it('goes back although a field of the dialog took the focus with autoFocus', async () => {
    render(
      <Opener>
        <input aria-label="Name" autoFocus />
      </Opener>,
    );
    const opener = press('Edit');
    expect(screen.getByLabelText('Name')).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' });
    await gone('Edit dialog');
    expect(opener).toHaveFocus();
  });

  /** A dialog that asks before it closes, with a text field in use. */
  function Editor() {
    const { confirm, dialog } = useDialogs();
    return (
      <>
        <Modal title="Page" onClose={() => {}} onBeforeClose={() => confirm({ title: 'Discard changes?', message: 'You have unsaved changes.' })}>
          <input aria-label="Title" />
        </Modal>
        {dialog}
      </>
    );
  }

  it('★ a cancelled "Discard changes?" returns to the field being edited', async () => {
    render(<Editor />);
    screen.getByLabelText('Title').focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    await screen.findByRole('dialog', { name: 'Discard changes?' });
    expect(screen.getByLabelText('Title')).not.toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await gone('Discard changes?');
    await waitFor(() => expect(screen.getByLabelText('Title')).toHaveFocus());
  });

  it('on a touch screen it returns to the dialog instead of a text field, which would open the keyboard', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('coarse'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    render(<Editor />);
    screen.getByLabelText('Title').focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    await screen.findByRole('dialog', { name: 'Discard changes?' });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await gone('Discard changes?');
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Page' })).toHaveFocus());
  });

  it('a dialog opened from a dropdown menu returns to the menu’s button', async () => {
    function Menu() {
      const [menu, setMenu] = useState(false);
      const [open, setOpen] = useState(false);
      return (
        <>
          <div>
            <span>
              <button type="button" aria-haspopup="menu" onClick={() => setMenu(true)}>
                Settings
              </button>
            </span>
            {menu && (
              <div role="menu">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenu(false);
                    setOpen(true);
                  }}
                >
                  Members
                </button>
              </div>
            )}
          </div>
          {open && (
            <Modal title="Members" onClose={() => setOpen(false)}>
              <p>hi</p>
            </Modal>
          )}
        </>
      );
    }
    render(<Menu />);
    const opener = press('Settings');
    const item = screen.getByRole('menuitem', { name: 'Members' });
    item.focus();
    fireEvent.click(item);
    fireEvent.keyDown(document, { key: 'Escape' });
    await gone('Members');
    expect(opener).toHaveFocus();
  });

  it('a dialog opened from a context menu returns to the row the menu was opened on', async () => {
    function Row() {
      const [menu, setMenu] = useState(false);
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setMenu(true)}>
            Home
          </button>
          {menu && <ContextMenu at={{ x: 1, y: 1 }} label="Actions" rows={[{ kind: 'item', label: 'Rename', onSelect: () => setOpen(true) }]} onClose={() => setMenu(false)} />}
          {open && (
            <Modal title="Rename" onClose={() => setOpen(false)}>
              <p>hi</p>
            </Modal>
          )}
        </>
      );
    }
    render(<Row />);
    const row = press('Home');
    const item = screen.getByRole('menuitem', { name: 'Rename' });
    expect(item).toHaveFocus();
    fireEvent.click(item);
    const dialog = screen.getByRole('dialog', { name: 'Rename' });
    expect(dialog.contains(document.activeElement)).toBe(true); // the closing menu must not take it back
    fireEvent.keyDown(document, { key: 'Escape' });
    await gone('Rename');
    expect(row).toHaveFocus();
  });

  it('stays in the dialog behind when the control that opened the second one is gone or disabled', async () => {
    function Outer() {
      const [done, setDone] = useState(false);
      return (
        <Modal title="Outer" onClose={() => {}}>
          {!done && <Opener name="Delete" onClose={() => setDone(true)} />}
        </Modal>
      );
    }
    render(<Outer />);
    press('Delete');
    fireEvent.keyDown(document, { key: 'Escape' });
    await gone('Delete dialog');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull());
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Outer' })).toHaveFocus());
  });

  it('does not take focus from whatever the caller moved it to', async () => {
    render(
      <>
        <Opener onClose={() => screen.getByLabelText('Search').focus()} />
        <input aria-label="Search" />
      </>,
    );
    press('Edit');
    fireEvent.keyDown(document, { key: 'Escape' });
    await gone('Edit dialog');
    expect(screen.getByLabelText('Search')).toHaveFocus();
  });

  it('★ does not pop up the tooltip of the button it returns to', async () => {
    function Tipped() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Tooltip tip="Page settings">
            <button type="button" onClick={() => setOpen(true)}>
              Gear
            </button>
          </Tooltip>
          {open && (
            <Modal title="Settings" onClose={() => setOpen(false)}>
              <p>hi</p>
            </Modal>
          )}
        </>
      );
    }
    render(<Tipped />);
    const gear = screen.getByRole('button', { name: 'Gear' });
    gear.focus();
    expect(await screen.findByText('Page settings')).toBeInTheDocument(); // reached by keyboard, it does show
    fireEvent.click(gear);
    await waitFor(() => expect(screen.queryByText('Page settings')).toBeNull());
    fireEvent.keyDown(document, { key: 'Escape' });
    await gone('Settings');
    expect(gear).toHaveFocus();
    expect(screen.queryByText('Page settings')).toBeNull();
  });
});
