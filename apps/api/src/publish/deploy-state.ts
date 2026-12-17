import type { DeployTarget } from '@sitewright/schema';

/** What a project's deploy targets hold, compared with what is saved. */
export interface DeployState {
  /** Something serves the site: it was deployed to a target, or it is hosted here and was built. */
  published: boolean;
  /** At least one target does not have everything that is saved. */
  dirty: boolean;
  /** Per target. Never its address or account: everyone who can read the project sees this. */
  targets: Array<{ id: string; name: string; protocol: DeployTarget['protocol']; lastDeployedAt: string | null; upToDate: boolean }>;
}

/** Whether what was deployed at `deployedAt` lacks the content last changed at `latest`. Never deployed = behind. */
export function isBehind(deployedAt: string | null | undefined, latest: Date | null): boolean {
  if (latest === null) return false;
  return !deployedAt || Date.parse(deployedAt) < latest.getTime();
}

/**
 * "Is the site out of date?" has an answer only per destination. The build this server keeps (`release`) says nothing
 * about a site served from a webspace or a git host, which is deployed without one.
 */
export function deployState(
  targets: ReadonlyArray<Pick<DeployTarget, 'id' | 'name' | 'protocol' | 'lastDeployedAt'>>,
  release: { publishedAt: string } | null,
  latest: Date | null,
): DeployState {
  const states = targets.map((t) => ({
    id: t.id,
    name: t.name,
    protocol: t.protocol,
    lastDeployedAt: t.lastDeployedAt ?? null,
    upToDate: !isBehind(t.lastDeployedAt, latest),
  }));
  return {
    // A changed set-up (demo, minified) forgets when a target was deployed, but a site hosted here is still served.
    published: states.some((t) => t.lastDeployedAt !== null || (t.protocol === 'local' && release !== null)),
    dirty: states.length === 0 ? isBehind(release?.publishedAt, latest) : states.some((t) => !t.upToDate),
    targets: states,
  };
}
