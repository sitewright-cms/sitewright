import { type Project } from '../../api';
import { Modal } from '../ui/Modal';
import { DeployTargetWizard } from './DeployTargetWizard';
import { ScheduledPublishing } from './ScheduledPublishing';

/**
 * The deploy-targets modal (opened from the header). Local hosting + external servers are all DEPLOY
 * TARGETS, configured here via the {@link DeployTargetWizard} (four entry points: Local Hosting /
 * FTP-FTPS / SSH-SFTP / Git, each creatable + editable in place). `onSaved` (bumped on close) refreshes
 * the header so a newly-added target surfaces its Deploy button.
 */
export function PublishDeployModal({
  project,
  sitesDomain,
  isStaff,
  onClose,
  onSaved,
}: {
  project: Project;
  /** `SW_SITES_DOMAIN` when subdomain routing is on (see DeployTargetWizard). */
  sitesDomain?: string;
  /** Agency staff (platform admin/developer) — gates the force-verify escape hatch on a custom domain. */
  isStaff?: boolean;
  /** Retained for call-site compatibility; the modal is now a single deploy-targets view. */
  initialTab?: 'publish' | 'deploy';
  onClose: () => void;
  onSaved?: () => void;
}) {
  return (
    <Modal
      title="Deploy targets"
      size="lg"
      onClose={() => {
        onSaved?.();
        onClose();
      }}
    >
      <div className="p-5">
        <p className="mb-3 rounded-lg bg-slate-50 dark:bg-white/5 p-3 text-xs text-slate-500 dark:text-slate-400">
          Choose where to deploy your site. <strong className="font-bold text-slate-700 dark:text-slate-200">Local Hosting</strong> serves it
          on this platform at <code className="rounded bg-white dark:bg-slate-900 px-1">/sites/{project.slug}/</code>;{' '}
          <strong>FTP / FTPS / SFTP</strong> upload it to your own server; <strong>Git</strong> pushes it to a branch.
          Final page assembly happens at deploy time.
        </p>
        <DeployTargetWizard project={project} sitesDomain={sitesDomain} isStaff={isStaff} />
        {/* Also in the Deploy menu; repeated here because the phone header has no menu caret. */}
        <details className="mt-5 rounded-lg border border-slate-200 dark:border-white/10">
          <summary className="cursor-pointer px-3 py-2 text-sm font-bold text-slate-700 dark:text-slate-200">Scheduled publishing</summary>
          <div className="border-t border-slate-200 p-3 dark:border-white/10">
            <ScheduledPublishing projectId={project.id} />
          </div>
        </details>
      </div>
    </Modal>
  );
}
