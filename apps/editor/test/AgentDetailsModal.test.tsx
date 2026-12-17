import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

const { listAgentConnections, disconnectAgent } = vi.hoisted(() => ({
  listAgentConnections: vi.fn<(id: string) => Promise<{ items: unknown[] }>>(),
  disconnectAgent: vi.fn<(pid: string, id: string) => Promise<void>>(),
}));
vi.mock('../src/api', () => ({
  api: {
    listAgentConnections: (id: string) => listAgentConnections(id),
    disconnectAgent: (pid: string, id: string) => disconnectAgent(pid, id),
  },
}));

import { AgentDetailsModal } from '../src/views/AgentDetailsModal';

const conn = (over: Record<string, unknown> = {}) => ({
  id: 'oauth:u1',
  kind: 'oauth',
  name: 'ChatGPT',
  role: 'owner',
  capabilities: ['content:read', 'content:write'],
  connectedAt: '2026-06-09T00:00:00.000Z',
  expiresAt: '2030-01-01T00:00:00.000Z',
  lastUsedAt: '2026-06-10T00:00:00.000Z',
  ...over,
});

beforeEach(() => {
  listAgentConnections.mockReset();
  disconnectAgent.mockReset();
});

describe('AgentDetailsModal', () => {
  it('lists a live OAuth/MCP session with its badge and capabilities', async () => {
    listAgentConnections.mockResolvedValue({ items: [conn()] });
    render(<AgentDetailsModal projectId="p" onClose={() => {}} />);
    expect(await screen.findByText('ChatGPT')).toBeInTheDocument();
    expect(screen.getByText('OAuth / MCP')).toBeInTheDocument();
    expect(screen.getByText('content:write')).toBeInTheDocument();
  });

  it('distinguishes a personal token from an OAuth session', async () => {
    listAgentConnections.mockResolvedValue({ items: [conn({ id: 'k2', name: 'CI bot', kind: 'pat' })] });
    render(<AgentDetailsModal projectId="p" onClose={() => {}} />);
    expect(await screen.findByText('Personal token')).toBeInTheDocument();
  });

  it('leads with the connect guide (4 tabs) when there are no connections', async () => {
    listAgentConnections.mockResolvedValue({ items: [] });
    render(<AgentDetailsModal projectId="p" onClose={() => {}} />);
    expect(await screen.findByText('Connect an agent')).toBeInTheDocument();
    // Four connect options, as tabs: three hosted (ChatGPT / Claude.ai / Le Chat) + local CLI.
    expect(screen.getByRole('tab', { name: 'ChatGPT.com' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Claude.ai' })).toBeInTheDocument();
    const leChatTab = screen.getByRole('tab', { name: 'Le Chat' });
    const cliTab = screen.getByRole('tab', { name: 'Local CLI Agents' });
    // The default (ChatGPT) tab shows the remote MCP server URL (origin/mcp) and the accurate
    // plan note — Developer mode is a staged beta that's been reachable on free accounts too.
    expect(screen.getByText(/\/mcp$/)).toBeInTheDocument();
    expect(screen.getByText(/reachable on free accounts/)).toBeInTheDocument();
    // Claude.ai custom connectors DO work on Free (one connector).
    screen.getByRole('tab', { name: 'Claude.ai' }).click();
    expect(await screen.findByText(/including Free/)).toBeInTheDocument();
    // Le Chat is also free.
    leChatTab.click();
    expect(await screen.findByText(/Free plan/)).toBeInTheDocument();
    // The CLI tab points at the SAME remote endpoint as the hosted clients. There is no npm package
    // and no stdio launcher — `@sitewright/cli` was never published, so an install step was an
    // instruction nobody could follow. It must not come back.
    cliTab.click();
    // Two variants are offered — plain browser sign-in, and the same line with a bearer key.
    expect(await screen.findAllByText(/claude mcp add --transport http/)).toHaveLength(2);
    expect(screen.getByText(/Authorization: Bearer swk_/)).toBeInTheDocument();
    expect(screen.getByText(/"mcpServers"/)).toBeInTheDocument();
    expect(screen.getByText(/"type": "http"/)).toBeInTheDocument();
    expect(screen.queryByText(/@sitewright\/cli/)).not.toBeInTheDocument();
    expect(screen.queryByText(/sitewright config/)).not.toBeInTheDocument();
  });

  it('disconnects only after a two-step confirm, reloads, and notifies onChanged', async () => {
    listAgentConnections.mockResolvedValueOnce({ items: [conn()] }).mockResolvedValueOnce({ items: [] });
    disconnectAgent.mockResolvedValue(undefined);
    const onChanged = vi.fn();
    render(<AgentDetailsModal projectId="p" onClose={() => {}} onChanged={onChanged} />);

    // First click arms the confirm; nothing is revoked yet.
    (await screen.findByRole('button', { name: 'Disconnect' })).click();
    expect(disconnectAgent).not.toHaveBeenCalled();

    // The confirm click severs the session (by its opaque oauth:<user> id), then the list reloads.
    (await screen.findByRole('button', { name: 'Confirm' })).click();
    await waitFor(() => expect(disconnectAgent).toHaveBeenCalledWith('p', 'oauth:u1'));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    // Now empty → the guide leads. The guide also TRAILS a list that has connections, so finding it proves
    // nothing until the reload has landed: wait for the session to leave the list first.
    await waitFor(() => expect(screen.queryByText('ChatGPT')).not.toBeInTheDocument());
    expect(listAgentConnections).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Connect an agent')).toBeInTheDocument();
  });

  it('shows a member token with its owner, and offers to revoke it only to someone who may', async () => {
    const member = conn({ id: 'member:t1', kind: 'member', name: 'Site fleet', owner: 'dev@agency.test', capabilities: ['content:read', 'projects:create'] });
    listAgentConnections.mockResolvedValue({ items: [{ ...member, canRevoke: false }] });
    const { unmount } = render(<AgentDetailsModal projectId="p" onClose={() => {}} />);
    expect(await screen.findByText('Member token')).toBeInTheDocument();
    expect(screen.getByText('dev@agency.test')).toBeInTheDocument();
    expect(screen.getByText('projects:create')).toBeInTheDocument();
    // Not theirs and not an admin: no button that could only fail.
    expect(screen.getByText('Managed by its owner')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Revoke' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();
    unmount();

    listAgentConnections.mockReset().mockResolvedValueOnce({ items: [{ ...member, canRevoke: true }] }).mockResolvedValueOnce({ items: [] });
    disconnectAgent.mockResolvedValue(undefined);
    render(<AgentDetailsModal projectId="p" onClose={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke' }));
    // It is not a per-project disconnect, and the confirm says so.
    expect(await screen.findByText('Revoke on every project?')).toBeInTheDocument();
    expect(disconnectAgent).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(disconnectAgent).toHaveBeenCalledWith('p', 'member:t1'));
  });

  it('surfaces a load error', async () => {
    listAgentConnections.mockRejectedValue(new Error('boom'));
    render(<AgentDetailsModal projectId="p" onClose={() => {}} />);
    expect(await screen.findByText('boom')).toBeInTheDocument();
  });
});
