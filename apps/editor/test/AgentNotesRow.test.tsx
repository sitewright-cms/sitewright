import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AGENT_NOTES_MAX } from '@sitewright/schema';

const { api, ApiError } = vi.hoisted(() => {
  class ApiError extends Error {
    constructor(
      public readonly status: number,
      message: string,
    ) {
      super(message);
    }
  }
  return { api: { getAgentNotes: vi.fn(), putAgentNotes: vi.fn() }, ApiError };
});
vi.mock('../src/api', () => ({ api, ApiError }));

import { AgentNotesRow } from '../src/views/settings/AgentNotesRow';
import { __resetUnsavedWork, hasUnsavedWork } from '../src/lib/unsaved-work';

const row = () => screen.getByRole('button', { name: "Edit this project's notes for agents" });
const field = () => screen.findByRole('textbox', { name: 'Notes' });
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const saveButton = () => screen.getByRole('button', { name: 'Save notes' });

beforeEach(() => {
  api.getAgentNotes.mockReset();
  api.putAgentNotes.mockReset();
  __resetUnsavedWork();
});

describe("the project's notes for agents", () => {
  it('a project without any says so, and the first save writes them', async () => {
    api.getAgentNotes.mockRejectedValue(new ApiError(404, 'agent_notes not found'));
    api.putAgentNotes.mockResolvedValue({ item: { text: 'Prices include VAT.' }, version: 'v1' });
    render(<AgentNotesRow projectId="p1" />);
    await waitFor(() => expect(row()).toHaveTextContent('none'));
    fireEvent.click(row());
    const input = await field();
    expect(input).toHaveValue('');
    expect(input).toHaveFocus();
    expect(saveButton()).toBeDisabled();
    type(input, 'Prices include VAT.');
    expect(hasUnsavedWork()).toBe(true);
    fireEvent.click(saveButton());
    expect(await screen.findByText(/^Saved\./)).toBeInTheDocument();
    expect(api.putAgentNotes).toHaveBeenCalledWith('p1', { text: 'Prices include VAT.' }, null);
    // Waited for: React releases it in an effect, a moment after the message is on screen.
    await waitFor(() => expect(hasUnsavedWork()).toBe(false));
  });

  it('saves with the version it read, and a note written meanwhile is offered instead of overwritten', async () => {
    api.getAgentNotes.mockResolvedValue({ item: { text: 'Old.' }, version: 'v1' });
    render(<AgentNotesRow projectId="p1" />);
    await waitFor(() => expect(row()).toHaveTextContent('written'));
    fireEvent.click(row());
    type(await field(), 'Mine.');
    api.putAgentNotes.mockRejectedValue(new ApiError(409, 'changed'));
    fireEvent.click(saveButton());
    expect(await screen.findByText(/changed elsewhere/)).toBeInTheDocument();
    expect(api.putAgentNotes).toHaveBeenCalledWith('p1', { text: 'Mine.' }, 'v1');
    expect(await field()).toHaveValue('Mine.'); // nothing is lost until the user says so
    api.getAgentNotes.mockResolvedValue({ item: { text: 'From an agent.' }, version: 'v2' });
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    await waitFor(async () => expect(await field()).toHaveValue('From an agent.'));
    expect(await field()).toHaveFocus();
  });

  it('keeps what was typed while a save was running, as unsaved', async () => {
    api.getAgentNotes.mockResolvedValue({ item: { text: '' }, version: 'v1' });
    let finish: (v: unknown) => void = () => {};
    api.putAgentNotes.mockReturnValue(new Promise((r) => (finish = r)));
    render(<AgentNotesRow projectId="p1" />);
    fireEvent.click(row());
    const input = await field();
    type(input, 'One.');
    fireEvent.click(saveButton());
    type(input, 'One. Two.');
    // Closing now would promise to discard a text that is being stored.
    fireEvent.click(screen.getByRole('button', { name: /^Close/ }));
    await Promise.resolve();
    expect(screen.queryByText('Discard your unsaved changes to the notes?')).toBeNull();
    expect(input).toBeInTheDocument();
    finish({ item: { text: 'One.' }, version: 'v2' });
    await waitFor(() => expect(saveButton()).toBeEnabled());
    expect(input).toHaveValue('One. Two.');
    expect(screen.queryByText(/^Saved\./)).toBeNull();
  });

  it('a text over the limit says by how much, and is not sent', async () => {
    api.getAgentNotes.mockResolvedValue({ item: { text: '' }, version: 'v1' });
    render(<AgentNotesRow projectId="p1" />);
    fireEvent.click(row());
    const input = await field();
    type(input, 'x'.repeat(AGENT_NOTES_MAX + 12));
    expect(screen.getByText(/shorten by 12 to save/)).toBeInTheDocument();
    expect(input).toBeInvalid();
    expect(saveButton()).toBeDisabled();
  });

  it('a failed read is not shown as an empty field that a save would overwrite', async () => {
    api.getAgentNotes.mockRejectedValue(new ApiError(500, 'the database is busy'));
    render(<AgentNotesRow projectId="p1" />);
    await waitFor(() => expect(row()).toHaveTextContent('not readable'));
    fireEvent.click(row());
    expect(await screen.findByText('the database is busy')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(saveButton()).toBeDisabled();
    api.getAgentNotes.mockResolvedValue({ item: { text: 'There.' }, version: 'v1' });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await field()).toHaveValue('There.');
  });

  it('reads the state again when the dialog closes', async () => {
    api.getAgentNotes.mockResolvedValue({ item: { text: '' }, version: 'v1' });
    render(<AgentNotesRow projectId="p1" />);
    await waitFor(() => expect(row()).toHaveTextContent('none'));
    fireEvent.click(row());
    await field();
    api.getAgentNotes.mockResolvedValue({ item: { text: 'From an agent.' }, version: 'v2' });
    fireEvent.click(screen.getByRole('button', { name: /^Close/ }));
    await waitFor(() => expect(row()).toHaveTextContent('written'));
  });

  it('asks before unsaved changes are discarded', async () => {
    api.getAgentNotes.mockResolvedValue({ item: { text: '' }, version: 'v1' });
    render(<AgentNotesRow projectId="p1" />);
    fireEvent.click(row());
    type(await field(), 'Draft.');
    fireEvent.click(screen.getByRole('button', { name: /^Close/ }));
    expect(await screen.findByText('Discard your unsaved changes to the notes?')).toBeInTheDocument();
  });
});
