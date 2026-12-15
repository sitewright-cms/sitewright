import { utcToWallTime } from '@sitewright/core';
import type { ScheduleRunItem } from '../db/schema.js';
import type { RenderedBody, SubmissionMail } from '../mail/mailer.js';
import { nextAttemptAt } from '../mail/delivery-policy.js';
import type { ScheduleRun, ScheduleRunsRepository } from './runs.js';

/**
 * THE FAILURE MAIL — when a scheduled deploy has failed for good (its retries used up), everyone on the project
 * is told by email: what it was for, what went wrong, and where to try again. A launch that silently did not
 * happen is the failure this feature exists to prevent; the editor's red badge only helps someone who looks.
 *
 * Sent through the platform's own mail server, branded with the platform's name (it is about the editor, not the
 * site). No mail server, nobody with an address, or the project switched it off (`website.scheduleFailureMails`):
 * not sent, and not tried again. A mail server that refuses: tried again on the form mails' backoff.
 */

export interface FailureMailProject {
  name: string;
  /** The site's time zone, for the times in the mail. */
  zone: string;
  /** `website.scheduleFailureMails !== false`. */
  mailsOn: boolean;
}

export interface FailureMailDeps {
  runs: Pick<ScheduleRunsRepository, 'claimNotify' | 'notified'>;
  /** The project, or null when it is gone (deleted, in the bin). */
  project: (projectId: string) => Promise<FailureMailProject | null>;
  /** The addresses of everyone on the project. */
  recipients: (projectId: string) => Promise<string[]>;
  /** False when the platform has no mail server; throws when the server refuses. */
  send: (mail: SubmissionMail) => Promise<boolean>;
  platformName: () => Promise<string>;
  /** Where the editor is (the platform's public URL), when known. */
  editorUrl?: string;
  log: { warn: (obj: object, msg: string) => void; info: (obj: object, msg: string) => void };
  now?: () => Date;
}

const ACTION_WORDS: Readonly<Record<ScheduleRunItem['action'], string>> = {
  publish: 'go live',
  unpublish: 'come down',
  show: 'show',
  hide: 'hide',
  rebuild: 'rebuild the site',
};

function describeItem(item: ScheduleRunItem, zone: string): string {
  const when = utcToWallTime(item.at, zone).replace('T', ' ');
  if (item.kind === 'rebuild') return `the daily rebuild (${when})`;
  const what = item.kind === 'page' ? `page “${item.label}”` : item.kind === 'entry' ? `${item.scope} entry “${item.label}”` : item.label;
  return `${what} — to ${ACTION_WORDS[item.action]} at ${when}`;
}

const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The mail (subject + body) for a run that failed for good. Exported for the tests. */
export function renderFailureMail(run: ScheduleRun, project: FailureMailProject, platformName: string, editorUrl: string | undefined): { subject: string; body: RenderedBody } {
  // A header: no line breaks, whatever the project is called.
  const subject = `Scheduled deploy failed: ${project.name}`.replace(/[\r\n]+/g, ' ');
  const items = run.items.slice(0, 20).map((i) => describeItem(i, project.zone));
  const more = run.items.length > items.length ? [`…and ${run.items.length - items.length} more`] : [];
  // Which targets did not take the site — never WHY: a target's error names its host and paths, which the Scheduled
  // list shows only to those who may deploy (schedule-routes.ts), and this mail goes to everyone on the project.
  // A run whose targets all answered failed in the build: that reason is the content's, shown to every reader.
  const failed = run.targets.filter((t) => !t.ok).map((t) => `${t.name} did not take the site (the reason is in the Scheduled list)`);
  const problems = failed.length > 0 ? failed : [run.lastError ?? 'the deploy did not complete'];
  const where = `In ${platformName}, open “${project.name}” and choose Publish → Scheduled to try it again.`;
  const text = [
    `The scheduled deploy of “${project.name}” did not go through. It was tried ${run.attempts} times and has stopped trying, so the live site does not show these changes yet:`,
    '',
    ...[...items, ...more].map((l) => `  • ${l}`),
    '',
    'What went wrong:',
    ...problems.map((l) => `  • ${l}`),
    '',
    where,
    ...(editorUrl ? [editorUrl] : []),
    '',
    `Times are on the site’s clock (${project.zone}). You get this mail because you work on “${project.name}”; it can be switched off in the project’s Website settings.`,
  ].join('\n');
  const li = (l: string) => `<li>${escapeHtml(l)}</li>`;
  const html = [
    `<p>The scheduled deploy of <strong>${escapeHtml(project.name)}</strong> did not go through. It was tried ${run.attempts} times and has stopped trying, so the live site does not show these changes yet:</p>`,
    `<ul>${[...items, ...more].map(li).join('')}</ul>`,
    '<p>What went wrong:</p>',
    `<ul>${problems.map(li).join('')}</ul>`,
    `<p>${escapeHtml(where)}${editorUrl ? `<br><a href="${escapeHtml(editorUrl)}">${escapeHtml(editorUrl)}</a>` : ''}</p>`,
    `<p style="color:#666;font-size:12px">Times are on the site’s clock (${escapeHtml(project.zone)}). You get this mail because you work on “${escapeHtml(project.name)}”; it can be switched off in the project’s Website settings.</p>`,
  ].join('\n');
  return { subject, body: { text, html } };
}

export class ScheduleFailureMailer {
  private running = false;
  private readonly now: () => Date;

  constructor(private readonly deps: FailureMailDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /** Sends the failure mails that are due. Single-flight. */
  async pass(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (const run of await this.deps.runs.claimNotify(this.now())) {
        try {
          await this.deps.runs.notified(run, await this.sendFor(run));
        } catch (err) {
          // Recording the outcome failed: the lease runs out and the mail is tried again.
          this.deps.log.warn({ projectId: run.projectId, errMsg: err instanceof Error ? err.message : String(err) }, 'a scheduled deploy failure mail could not be recorded');
        }
      }
    } finally {
      this.running = false;
    }
  }

  private async sendFor(run: ScheduleRun): Promise<'sent' | 'unsent' | Date> {
    const project = await this.deps.project(run.projectId);
    if (!project || !project.mailsOn) return 'unsent';
    const to = [...new Set((await this.deps.recipients(run.projectId)).filter((a) => a.includes('@')))];
    if (to.length === 0) return 'unsent';
    const { subject, body } = renderFailureMail(run, project, await this.deps.platformName(), this.deps.editorUrl);
    let sent = 0;
    let lastError = '';
    // One mail per person: nobody learns who else works on the project from the To line.
    for (const recipient of to) {
      try {
        if (!(await this.deps.send({ recipient, subject, formName: subject, fields: {}, rendered: body }))) return sent > 0 ? 'sent' : 'unsent';
        sent++;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }
    if (sent > 0) {
      this.deps.log.info({ projectId: run.projectId, recipients: sent }, 'scheduled deploy failure mailed');
      return 'sent';
    }
    const retryAt = nextAttemptAt(run.notifyAttempts, this.now().getTime());
    this.deps.log.warn({ projectId: run.projectId, attempt: run.notifyAttempts, errMsg: lastError }, 'scheduled deploy failure mail was refused');
    return retryAt === null ? 'unsent' : new Date(retryAt);
  }
}
