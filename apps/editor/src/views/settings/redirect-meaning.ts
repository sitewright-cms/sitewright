/** The HTTP statuses a redirect rule may use, in the order the editor offers them. */
export const REDIRECT_STATUSES = [301, 302, 307, 308] as const;

type RedirectStatus = (typeof REDIRECT_STATUSES)[number];

/**
 * What each status means to someone running a site: whether the move is for good (search engines move the
 * old address's ranking to the new one) or for a while (they keep the old one), and whether a submitted
 * form reaches the new address. 301/302 turn a form's POST into a plain visit; 307/308 send it on intact.
 */
const MEANING: Record<RedirectStatus, { kind: 'Permanent' | 'Temporary'; keepsForms: boolean }> = {
  301: { kind: 'Permanent', keepsForms: false },
  302: { kind: 'Temporary', keepsForms: false },
  307: { kind: 'Temporary', keepsForms: true },
  308: { kind: 'Permanent', keepsForms: true },
};

const meaningOf = (status: number) => MEANING[status as RedirectStatus] as (typeof MEANING)[RedirectStatus] | undefined;

/** Whether search engines treat the move as temporary. An unknown status is not claimed to be either. */
export const isTemporaryRedirect = (status: number): boolean => meaningOf(status)?.kind === 'Temporary';

/** "301 · Permanent": the code and its kind, short enough for a summary row. */
export function redirectShortLabel(status: number): string {
  const m = meaningOf(status);
  return m ? `${status} · ${m.kind}` : String(status);
}

/** "308 · Permanent, keeps form data": the whole meaning, for the status picker. */
export function redirectLabel(status: number): string {
  const m = meaningOf(status);
  return m?.keepsForms ? `${redirectShortLabel(status)}, keeps form data` : redirectShortLabel(status);
}
