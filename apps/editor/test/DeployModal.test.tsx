import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import type { DeployProgressEvent, StreamDoneResult } from '../src/api';

type Handlers = { onProgress: (e: DeployProgressEvent) => void; onDone: (d: StreamDoneResult) => void; onError: (m: string) => void };
let handlers: Handlers | null = null;
const getSettings = vi.fn();
vi.mock('../src/api', () => ({
  api: {
    getSettings: (...a: unknown[]) => getSettings(...a),
    deployTargetStream: (_p: string, _t: string, h: Handlers) => {
      handlers = h;
      return new Promise(() => {});
    },
    updateDeployTarget: vi.fn(),
  },
}));

import { DeployModal } from '../src/views/publish/DeployModal';

const project = { id: 'p', name: 'Acme', slug: 'acme', role: 'owner' as const };
const github = {
  id: 'gh',
  name: 'GitHub Pages',
  protocol: 'git' as const,
  repoUrl: 'https://github.com/acme/acme.github.io.git',
  branch: 'gh-pages',
};
const MB = 1024 * 1024;

beforeEach(() => {
  handlers = null;
  getSettings.mockReset();
  getSettings.mockResolvedValue({ item: { website: { siteUrl: 'https://acme.github.io' } } });
});

const bar = (): HTMLProgressElement => screen.getByLabelText('Deploy progress') as HTMLProgressElement;
const emit = (e: DeployProgressEvent): void => act(() => handlers!.onProgress(e));

describe('DeployModal — a git push, step by step', () => {
  it('counts the files it stages', () => {
    render(<DeployModal project={project} target={github} onClose={vi.fn()} />);
    emit({ phase: 'preparing', index: 150, total: 317 });
    expect(screen.getByText('Staging files 150/317…')).toBeInTheDocument();
    expect(bar()).toHaveAttribute('value', '150');
    expect(bar()).toHaveAttribute('max', '317');
  });

  it('packs with an animated bar, then shows the upload as bytes of the whole, with its speed', () => {
    render(<DeployModal project={project} target={github} onClose={vi.fn()} />);
    emit({ phase: 'packing', total: 317 });
    expect(screen.getByText('Packing 317 files…')).toBeInTheDocument();
    expect(bar()).not.toHaveAttribute('value');

    // No speed until one is measured: bytes over time would count the send buffer's instant first MB.
    emit({ phase: 'uploading', bytes: 4 * MB, bytesTotal: 34 * MB, elapsedMs: 5 });
    expect(screen.getByText('GIT · HTTPS · 4.0 MB')).toBeInTheDocument();
    emit({ phase: 'uploading', bytes: 12 * MB, bytesTotal: 34 * MB, elapsedMs: 2100, bytesPerSec: 3.8 * MB });
    expect(screen.getByText('Uploading to gh-pages: 12 MB of 34 MB')).toBeInTheDocument();
    expect(bar()).toHaveAttribute('value', String(12 * MB));
    expect(bar()).toHaveAttribute('max', String(34 * MB));
    expect(screen.getByText('GIT · HTTPS · 12 MB · 3.8 MB/s')).toBeInTheDocument();
  });

  it('says whose answer it waits for once everything is sent, on a full bar', () => {
    render(<DeployModal project={project} target={github} onClose={vi.fn()} />);
    emit({ phase: 'confirming', bytes: 34 * MB, bytesTotal: 34 * MB, elapsedMs: 9000 });
    expect(screen.getByText('Waiting for GitHub to receive and accept the push…')).toBeInTheDocument();
    expect(bar()).toHaveAttribute('value', '1');
    expect(bar()).toHaveAttribute('max', '1');
  });

  it('ends on the pushed commit, with what it sent and how fast', () => {
    render(<DeployModal project={project} target={github} onClose={vi.fn()} />);
    act(() => handlers!.onDone({ protocol: 'git', branch: 'gh-pages', commit: '1b5b2e3abcdef', bytes: 34 * MB, elapsedMs: 9000 }));
    expect(screen.getByText('Pushed to gh-pages · 1b5b2e3.')).toBeInTheDocument();
    expect(screen.getByText('GIT · HTTPS · 34 MB in 9.0 s · 3.8 MB/s')).toBeInTheDocument();
  });

  it('over SSH, counts git’s objects (git gives no byte total) and names a host it does not know', () => {
    const ssh = { ...github, repoUrl: 'git@git.acme.example:web/site.git' };
    render(<DeployModal project={project} target={ssh} onClose={vi.fn()} />);
    emit({ phase: 'packing', index: 40, total: 120 });
    expect(screen.getByText('Packing objects 40/120…')).toBeInTheDocument();
    emit({ phase: 'uploading', index: 60, total: 120, bytes: 5 * MB, elapsedMs: 2000, bytesPerSec: 2.5 * MB });
    expect(screen.getByText('Uploading to gh-pages: 60/120 objects')).toBeInTheDocument();
    expect(bar()).toHaveAttribute('value', '60');
    expect(screen.getByText('GIT · SSH · 5.0 MB · 2.5 MB/s')).toBeInTheDocument();
    emit({ phase: 'confirming', bytes: 9 * MB, elapsedMs: 3000 });
    expect(screen.getByText('Waiting for git.acme.example to receive and accept the push…')).toBeInTheDocument();
  });
});

describe('DeployModal — a git remote over plain http', () => {
  it('says the push is not encrypted, as its token travels in the clear', () => {
    const plain = { ...github, repoUrl: 'http://git.acme.example/site.git' };
    render(<DeployModal project={project} target={plain} onClose={vi.fn()} />);
    emit({ phase: 'uploading', bytes: 2 * MB, bytesTotal: 4 * MB, elapsedMs: 1000, bytesPerSec: 2 * MB });
    expect(screen.getByText('GIT · NOT encrypted · 2.0 MB · 2.0 MB/s')).toBeInTheDocument();
  });
});

describe('DeployModal — an FTP/SFTP deploy is unchanged', () => {
  it('ends on the files it uploaded, with the transfer line as before', () => {
    const sftp = { id: 's', name: 'Server', protocol: 'sftp' as const, host: 'files.acme.example', remoteDir: '/www' };
    render(<DeployModal project={project} target={sftp} onClose={vi.fn()} />);
    act(() =>
      handlers!.onDone({ protocol: 'sftp', files: 10, uploaded: 10, strategy: 'files', bytes: MB, elapsedMs: 2000, security: 'ssh' }),
    );
    expect(screen.getByText('Deployed 10 files.')).toBeInTheDocument();
    // No connection-security suffix on the done line: it never had one.
    expect(screen.getByText('SFTP · per-file · 1.0 MB in 2.0 s · 512 KB/s')).toBeInTheDocument();
  });
});
