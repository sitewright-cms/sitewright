import { useEffect, useState } from 'react';
import { api } from '../api';
import { useProjectEvents } from './use-project-events';

/**
 * The site's own time zone (Website settings), or null when it has none — then scheduled times read in the
 * browser's. Re-read when the settings change, like {@link useSiteLocales}, and fetched where it is needed
 * for the same reason: a dataset entry opens from several places.
 */
export function useSiteTimeZone(projectId: string): string | null {
  const [zone, setZone] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  useProjectEvents(
    projectId,
    (c) => {
      if (c.kind === 'settings') setNonce((n) => n + 1);
    },
    () => setNonce((n) => n + 1),
  );
  useEffect(() => {
    let alive = true;
    void Promise.resolve()
      .then(() => api.getSettings(projectId))
      .then(({ item }) => {
        if (alive) setZone(item.website?.timeZone ?? null);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [projectId, nonce]);
  return zone;
}
