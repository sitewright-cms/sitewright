import { useEffect, useRef, useState } from 'react';

const message = (err: unknown): string => (err instanceof Error && err.message ? err.message : 'The search numbers could not be read');

/**
 * What `ask` answers, asked again whenever it changes (memoise it). While the next answer is on its way the last one
 * stays, with `loading` saying it is not the one asked for. Not `active`: a change waits until it is, so what nobody
 * looks at asks for nothing.
 */
export function useAnswer<T>(ask: () => Promise<T>, active = true): { answer: T | null; error: string | null; loading: boolean } {
  const [state, setState] = useState<{ to: (() => Promise<T>) | null; answer: T | null; error: string | null }>({ to: null, answer: null, error: null });
  // Newest request wins: a slow answer for the previous choice must not overwrite the current one.
  const newest = useRef<(() => Promise<T>) | null>(null);
  useEffect(() => {
    if (!active || newest.current === ask) return;
    newest.current = ask;
    ask().then(
      (answer) => {
        if (newest.current === ask) setState({ to: ask, answer, error: null });
      },
      (err: unknown) => {
        if (newest.current === ask) setState({ to: ask, answer: null, error: message(err) });
      },
    );
  }, [ask, active]);
  // Compared while rendering, so no render passes the last answer off as the one for the new choice.
  const loading = state.to !== ask;
  return { answer: state.answer, error: loading ? null : state.error, loading };
}
