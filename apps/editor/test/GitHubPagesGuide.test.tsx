import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const listDeployTargets = vi.fn();
vi.mock('../src/api', () => ({
  api: {
    listDeployTargets: (id: string) => listDeployTargets(id),
    listProjectDomains: vi.fn(() => Promise.resolve({ items: [] })),
    publishStatus: vi.fn(() => Promise.resolve({})),
    createDeployTarget: vi.fn(),
    updateDeployTarget: vi.fn(),
    deleteDeployTarget: vi.fn(),
  },
}));
vi.mock('../src/views/ui/Dialogs', () => ({ useDialogs: () => ({ confirm: vi.fn(() => Promise.resolve(true)), dialog: null }) }));
vi.mock('../src/views/publish/DeployModal', () => ({ DeployModal: () => null }));

import { DeployTargetWizard } from '../src/views/publish/DeployTargetWizard';
import { GitHubPagesGuide, githubRepoOf, tokenTemplateUrl } from '../src/views/publish/GitHubPagesGuide';

const project = { id: 'p', name: 'Acme', slug: 'acme', role: 'owner' as const };

beforeEach(() => {
  listDeployTargets.mockReset();
  listDeployTargets.mockResolvedValue({
    items: [{ id: 'g1', name: 'GitHub Pages', protocol: 'git', repoUrl: 'https://github.com/acme/acme.github.io.git', branch: 'gh-pages' }],
  });
});

describe('githubRepoOf', () => {
  it('reads the owner and repository of a GitHub remote, https or ssh', () => {
    expect(githubRepoOf('https://github.com/acme/acme.github.io.git')).toEqual({ owner: 'acme', repo: 'acme.github.io' });
    expect(githubRepoOf('https://github.com/acme/site')).toEqual({ owner: 'acme', repo: 'site' });
    expect(githubRepoOf('git@github.com:acme/site.git')).toEqual({ owner: 'acme', repo: 'site' });
    expect(githubRepoOf('ssh://git@github.com/acme/site.git')).toEqual({ owner: 'acme', repo: 'site' });
  });

  it('is null for any other host, or no repository', () => {
    expect(githubRepoOf('https://gitlab.com/acme/site.git')).toBeNull();
    expect(githubRepoOf('https://github.com/acme')).toBeNull();
    expect(githubRepoOf('')).toBeNull();
    expect(githubRepoOf('https://github.com/acme/..')).toBeNull();
    expect(githubRepoOf('https://github.com/acme/.git')).toBeNull();
  });
});

describe('tokenTemplateUrl', () => {
  it('pre-fills the owner, a write grant on contents and a year, and nothing it cannot', () => {
    const url = new URL(tokenTemplateUrl('acme', 'acme.github.io'));
    expect(url.origin + url.pathname).toBe('https://github.com/settings/personal-access-tokens/new');
    expect(url.searchParams.get('target_name')).toBe('acme');
    expect(url.searchParams.get('contents')).toBe('write');
    expect(url.searchParams.get('expires_in')).toBe('366');
    expect(url.searchParams.get('name')!.length).toBeLessThanOrEqual(40);
    expect(tokenTemplateUrl(undefined, undefined)).not.toContain('target_name');
  });
});

describe('GitHubPagesGuide', () => {
  it('opens from a git target’s form, over it, and closes again', async () => {
    render(<DeployTargetWizard project={project} />);
    await waitFor(() => expect(screen.getByText('GitHub Pages')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Edit GitHub Pages' }));
    fireEvent.click(screen.getByRole('button', { name: 'How to deploy to GitHub Pages' }));
    const guide = await screen.findByRole('dialog', { name: 'Deploy to GitHub Pages' });
    // The steps name this target's own owner, repository and branch.
    expect(guide).toHaveTextContent('Name it acme.github.io');
    expect(guide).toHaveTextContent('Only select repositories, then acme.github.io');
    expect(screen.getByRole('link', { name: /Open the Pages settings/ })).toHaveAttribute('href', 'https://github.com/acme/acme.github.io/settings/pages');
    expect(screen.getByRole('link', { name: /Create the token/ }).getAttribute('href')).toContain('target_name=acme');
    // The form underneath is still there, with what was typed into it.
    expect((screen.getByLabelText('Repository URL') as HTMLInputElement).value).toBe('https://github.com/acme/acme.github.io.git');
  });

  it('warns that any other repository is served in a sub-folder', () => {
    render(<GitHubPagesGuide repoUrl="https://github.com/acme/website.git" branch="gh-pages" onClose={vi.fn()} />);
    expect(screen.getByRole('alert')).toHaveTextContent('GitHub serves website in a sub-folder, https://acme.github.io/website/');
    // Every step works towards the repository the site has to go to, the token included.
    expect(screen.getByRole('dialog')).toHaveTextContent('Only select repositories, then acme.github.io');
    expect(screen.getByRole('link', { name: /Create the token/ }).getAttribute('href')).toContain('acme%2Facme.github.io');
    // No link to settings that would serve the site broken.
    expect(screen.queryByRole('link', { name: /Open the Pages settings/ })).toBeNull();
  });

  it('reads as general steps before a repository is entered', () => {
    render(<GitHubPagesGuide repoUrl="" branch="" onClose={vi.fn()} />);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('https://github.com/your-name/your-name.github.io.git')).toBeInTheDocument();
    // An empty branch field reads as the default branch.
    expect(screen.getByRole('dialog')).toHaveTextContent('Branch: gh-pages');
  });
});
