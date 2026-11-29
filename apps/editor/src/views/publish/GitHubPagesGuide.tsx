import type { ReactNode } from 'react';
import { AlertTriangle, Check, Copy } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { OutboundLink } from '../ui/OutboundLink';
import { useCopy } from '../ui/useCopy';
import { smallGhostButton } from '../../theme';

/**
 * HOW TO DEPLOY TO GITHUB PAGES — opened from a git target's form. Step by step, from an empty GitHub account to the
 * site live at `https://<owner>.github.io`: the repository, a token that can write to it and nothing else, this
 * target's fields, the first deploy, and the switch in GitHub that serves the branch. Once the form holds a GitHub
 * repository URL, the steps name that owner and repository, and the links open the right pages.
 */

/** The owner and repository of a GitHub remote (https or ssh), or null for any other host. */
export function githubRepoOf(repoUrl: string): { owner: string; repo: string } | null {
  // eslint-disable-next-line security/detect-unsafe-regex -- linear: anchored, and the optional `user@` cannot overlap what follows it
  const m = /^(?:https:\/\/(?:[^@/\s]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\/?$/i.exec(repoUrl.trim());
  if (!m) return null;
  const repo = m[2]!.replace(/\.git$/i, '');
  // "." and ".." are path steps, not repositories.
  return repo && !/^\.+$/.test(repo) ? { owner: m[1]!, repo } : null;
}

const NEW_REPO = 'https://github.com/new';
/** Fine-grained token template: owner, Contents read+write and a year's life are pre-filled; repositories are not. */
export function tokenTemplateUrl(owner: string | undefined, repo: string | undefined): string {
  const q = new URLSearchParams({
    name: `SiteWright deploy ${repo ?? 'GitHub Pages'}`.slice(0, 40),
    description: `SiteWright pushes the built site to ${owner && repo ? `${owner}/${repo}` : 'the GitHub Pages repository'}.`,
    ...(owner ? { target_name: owner } : {}),
    expires_in: '366',
    contents: 'write',
  });
  return `https://github.com/settings/personal-access-tokens/new?${q.toString()}`;
}

// Inline in a sentence, so it wraps between words where it can (an address never breaks mid-word for no reason).
const codeCls = 'break-words rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-800 dark:bg-white/10 dark:text-slate-100';

/** A value to type into GitHub or this form, with a Copy button. */
function CopyValue({ value, id, label, copied, copy }: { value: string; id: string; label: string; copied: string | null; copy: (t: string, id: string) => void }) {
  return (
    <span className="mt-1 flex min-w-0 items-center gap-1.5">
      <code className={`min-w-0 break-all ${codeCls}`}>{value}</code>
      <button type="button" className={smallGhostButton} aria-label={copied === id ? `Copied the ${label}` : `Copy the ${label}`} onClick={() => copy(value, id)}>
        {copied === id ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
        {copied === id ? 'Copied' : 'Copy'}
      </button>
    </span>
  );
}

function Step({ title, children }: { title: string; children: ReactNode }) {
  return (
    <li className="pl-1">
      <h4 className="text-sm font-semibold text-slate-800 dark:text-slate-100">{title}</h4>
      <div className="mt-1 flex flex-col gap-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">{children}</div>
    </li>
  );
}

export function GitHubPagesGuide({ repoUrl, branch, onClose }: { repoUrl: string; branch: string; onClose: () => void }) {
  const [copied, copy] = useCopy();
  const gh = githubRepoOf(repoUrl);
  const owner = gh?.owner;
  const pagesRepo = `${owner ?? 'your-name'}.github.io`;
  const siteUrl = `https://${pagesRepo.toLowerCase()}`;
  const deployBranch = branch.trim() || 'gh-pages';
  // A repository of any other name is served in a sub-folder, where a SiteWright site's root-relative files miss.
  const inSubFolder = gh !== null && gh.repo.toLowerCase() !== pagesRepo.toLowerCase();
  // The repository every step works towards: the `<owner>.github.io` one, also when the form names another (the
  // warning says to switch), so the token is made for the repository the site will actually be pushed to.
  const repo = pagesRepo;

  return (
    <Modal title="Deploy to GitHub Pages" size="md" elevate onClose={onClose} saveLabel="Close">
      <div className="flex flex-col gap-4 p-5">
        <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          GitHub Pages serves a website straight from a branch of a GitHub repository, free and over HTTPS. This target
          pushes the built site to that branch, one fresh commit per deploy.
        </p>

        {inSubFolder && (
          <p role="alert" className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>
              GitHub serves <strong>{gh.repo}</strong> in a sub-folder, <code className={codeCls}>{`${siteUrl}/${gh.repo}/`}</code>, and a
              SiteWright site has to be served at the root of its address. Deploy to the repository named{' '}
              <strong>{pagesRepo}</strong> instead.
            </span>
          </p>
        )}

        <ol className="flex list-decimal flex-col gap-4 pl-5 marker:text-xs marker:font-semibold marker:text-slate-500">
          <Step title="Create the repository">
            <p>
              Name it <strong>{pagesRepo}</strong>
              {owner ? '' : ', with your GitHub user or organization name in front'}: GitHub then serves the site at{' '}
              <code className={codeCls}>{siteUrl}</code>. Keep it public (Pages on a private repository needs a paid GitHub plan).
            </p>
            <span className="flex flex-wrap gap-1.5">
              <OutboundLink href={NEW_REPO}>Create a repository</OutboundLink>
            </span>
          </Step>

          <Step title="Make a token that can write to it">
            <p>A fine-grained personal access token, for this one repository only. The link fills in most of it:</p>
            <ul className="flex list-disc flex-col gap-1 pl-4">
              <li>
                <strong>Resource owner</strong>: {owner ? <strong>{owner}</strong> : 'the account that owns the repository'}.
              </li>
              <li>
                <strong>Repository access</strong>: <strong>Only select repositories</strong>, then <strong>{repo}</strong>. GitHub
                cannot fill this in from a link, so pick it yourself.
              </li>
              <li>
                <strong>Permissions</strong>: <strong>Contents</strong>, Read and write (filled in). Nothing else.
              </li>
            </ul>
            <p>
              The token lasts a year at most unless the organization allows longer; make a new one then and paste it in
              here. An organization that reviews tokens has an owner approve it first, under its Settings, Personal access
              tokens.
            </p>
            <span className="flex flex-wrap gap-1.5">
              <OutboundLink href={tokenTemplateUrl(owner, owner ? repo : undefined)}>Create the token</OutboundLink>
            </span>
          </Step>

          <Step title="Fill in this target">
            <p>
              <strong>Repository URL</strong>
              <CopyValue value={`https://github.com/${owner ?? 'your-name'}/${pagesRepo}.git`} id="repo" label="repository URL" copied={copied} copy={copy} />
            </p>
            <p>
              <strong>Branch</strong>: <code className={codeCls}>{deployBranch}</code>, a branch that holds only the built site. GitHub
              Pages can serve any branch.
            </p>
            <p>
              <strong>Access token</strong>: the token from step 2. It is stored encrypted and never shown again.
            </p>
            <p>
              <strong>Demo copy</strong>: on when the site’s forms, checkout and booking should work in the browser but send
              nothing. Off, they send to this SiteWright installation, which then needs a public address.
            </p>
            <p>
              Then <strong>Test connection</strong>: it checks that the token may push to the repository, without changing
              anything there.
            </p>
          </Step>

          <Step title="Save and deploy">
            <p>
              Save the target and choose <strong>Deploy</strong>. The first deploy creates the <strong>{deployBranch}</strong> branch.
              SiteWright adds an empty <code className={codeCls}>.nojekyll</code> file, so GitHub serves the site exactly as built.
            </p>
          </Step>

          <Step title="Serve the branch">
            <p>
              In the repository on GitHub: <strong>Settings</strong>, <strong>Pages</strong>, then under Build and deployment choose
              Source <strong>Deploy from a branch</strong>, branch <strong>{deployBranch}</strong> and folder <strong>/ (root)</strong>.
              GitHub may already serve the repository’s main branch; switch it to {deployBranch}.
            </p>
            <p>The site is live within a minute or two, and HTTPS is on by itself.</p>
            {gh && !inSubFolder && (
              <span className="flex flex-wrap gap-1.5">
                <OutboundLink href={`https://github.com/${gh.owner}/${gh.repo}/settings/pages`}>Open the Pages settings</OutboundLink>
              </span>
            )}
          </Step>

          <Step title="Give the site its address">
            <p>
              In <strong>Website Settings</strong>, set <strong>Production URL</strong> to the address below, so the sitemap, canonical
              links and social previews point there.
              <CopyValue value={siteUrl} id="site" label="site address" copied={copied} copy={copy} />
            </p>
          </Step>
        </ol>

        <div className="flex flex-col gap-1.5 border-t border-slate-200 pt-3 text-[11px] leading-relaxed text-slate-500 dark:border-white/10 dark:text-slate-400">
          <p>Each deploy replaces the branch with one new commit, so a change made on that branch by hand is lost at the next deploy.</p>
          <p>
            A custom domain does not work with this target yet: GitHub keeps it in a <code className={codeCls}>CNAME</code> file on
            the branch, and the next deploy removes it.
          </p>
          <p>GitHub Pages serves a site of up to 1 GB, with no file over 100 MB.</p>
        </div>
      </div>
    </Modal>
  );
}
