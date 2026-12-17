import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { SearchChart } from '../src/views/stats/search-performance-parts';

const day = (date: string, clicks: number) => ({ date, clicks, impressions: clicks * 20 });

describe('a chart’s tooltip', () => {
  it('stays open while the chart re-renders with the same figures, and closes when new ones arrive', () => {
    const daily = [day('2026-10-18', 5), day('2026-10-19', 1)];
    const { container, rerender } = render(<SearchChart daily={daily} />);
    fireEvent.mouseEnter(container.querySelector('g[data-day="2026-10-18"]')!);
    expect(screen.getByRole('tooltip')).toHaveTextContent('5 clicks');

    rerender(<SearchChart daily={daily} />);
    expect(screen.getByRole('tooltip')).toHaveTextContent('5 clicks');

    // A refresh brings other figures: the bubble would quote stale ones, so it closes.
    rerender(<SearchChart daily={[day('2026-10-18', 6), day('2026-10-19', 1)]} />);
    expect(screen.queryByRole('tooltip')).toBeNull();
    // …and the next hover quotes the new figures.
    fireEvent.mouseEnter(container.querySelector('g[data-day="2026-10-18"]')!);
    expect(screen.getByRole('tooltip')).toHaveTextContent('6 clicks');
  });
});
