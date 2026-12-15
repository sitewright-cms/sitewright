import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render, screen, fireEvent, within } from '@testing-library/react';
import { useState } from 'react';
import { DateTimeSelect } from '../src/views/ui/DateTimeSelect';
import { defaultWall, goLivePresets, takeDownPresets, takeDownStart } from '../src/views/publish/schedule-presets';
import { stubMatchMedia } from './stub-match-media';


// Tue 15 Dec 2026, 13:00 in Berlin.
const NOW = Date.parse('2026-12-15T12:00:00Z');
const ZONE = 'Europe/Berlin';

function Harness({ initial = '', presets = goLivePresets(ZONE, NOW), disabled = false }: { initial?: string; presets?: ReturnType<typeof goLivePresets>; disabled?: boolean }) {
  const [v, setV] = useState(initial);
  return (
    <>
      <DateTimeSelect label="Goes live at" value={v} zone={ZONE} now={NOW} presets={presets} disabled={disabled} disabledText="Already live" onChange={setV} />
      <output data-testid="value">{v}</output>
    </>
  );
}
const value = () => screen.getByTestId('value').textContent;
const field = () => screen.getByRole('button', { name: 'Goes live at' });
const day = (iso: string) => document.querySelector<HTMLButtonElement>(`[data-vc-date="${iso}"] [data-vc-date-btn]`)!;

beforeEach(stubMatchMedia);
afterEach(() => vi.unstubAllGlobals());

describe('DateTimeSelect — the platform date-time picker on the site clock', () => {
  it('side by side on a wide WINDOW, unless stacked for a narrow box such as a popover', () => {
    const { unmount } = render(<DateTimeSelect label="Goes live at" value="" zone={ZONE} now={NOW} presets={goLivePresets(ZONE, NOW)} onChange={() => {}} />);
    fireEvent.click(field());
    expect(screen.getByRole('group', { name: 'Choose goes live at' }).className).toContain('sm:grid-cols-');
    unmount();
    render(<DateTimeSelect label="Goes live at" value="" zone={ZONE} now={NOW} presets={goLivePresets(ZONE, NOW)} onChange={() => {}} stacked />);
    fireEvent.click(field());
    const group = screen.getByRole('group', { name: 'Choose goes live at' });
    expect(group.outerHTML).not.toMatch(/\bsm:/);
  });

  it('an empty field says so; one click on a preset sets it and closes', () => {
    render(<Harness />);
    expect(field()).toHaveTextContent('Pick a date and time');
    fireEvent.click(field());
    const picker = within(screen.getByRole('group', { name: 'Choose goes live at' }));
    fireEvent.click(picker.getByRole('button', { name: 'Tomorrow, 09:00' }));
    expect(value()).toBe('2026-12-16T08:00:00.000Z');
    expect(screen.queryByRole('group', { name: 'Choose goes live at' })).toBeNull();
    // The field reads the moment in words, on the site clock, and how far off it is.
    expect(field()).toHaveTextContent('Wed, 16 Dec 2026, 09:00');
    expect(field()).toHaveTextContent('in 20 hours');
  });

  it('picking a day keeps the time; the time controls move the time and keep the day', () => {
    render(<Harness initial="2026-12-16T08:00:00.000Z" />);
    fireEvent.click(field());
    // The calendar's own (native) listeners change React state: act() lets it render before we read it.
    act(() => day('2026-12-20').click());
    expect(value()).toBe('2026-12-20T08:00:00.000Z'); // Sun 20 Dec, still 09:00 in Berlin
    const hour = document.querySelector<HTMLInputElement>('[data-vc-time-range="hour"] input')!;
    hour.value = '14';
    act(() => void hour.dispatchEvent(new Event('input', { bubbles: true })));
    expect(value()).toBe('2026-12-20T13:00:00.000Z');
    const minute = document.querySelector<HTMLInputElement>('[data-vc-time-input="minute"] input')!;
    minute.value = '30';
    act(() => void minute.dispatchEvent(new Event('change', { bubbles: true })));
    expect(value()).toBe('2026-12-20T13:30:00.000Z');
  });

  it('applyOn="done": days and times picked are a draft; only Done or a quick pick hands a value on (once)', () => {
    const onChange = vi.fn();
    render(<DateTimeSelect label="Goes live at" value="" zone={ZONE} now={NOW} presets={goLivePresets(ZONE, NOW)} onChange={onChange} applyOn="done" />);
    fireEvent.click(field());
    act(() => day('2026-12-20').click());
    act(() => day('2026-12-21').click());
    const hour = document.querySelector<HTMLInputElement>('[data-vc-time-range="hour"] input')!;
    hour.value = '14';
    act(() => void hour.dispatchEvent(new Event('input', { bubbles: true })));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith('2026-12-21T13:00:00.000Z'); // Mon 21 Dec, 14:00 in Berlin
    fireEvent.click(field());
    fireEvent.click(screen.getByRole('button', { name: 'Tomorrow, 09:00' }));
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('days before today cannot be picked (a schedule looks forward)', () => {
    render(<Harness />);
    fireEvent.click(field());
    expect(document.querySelector('[data-vc-date="2026-12-14"]')).toHaveAttribute('data-vc-date-disabled');
    expect(document.querySelector('[data-vc-date="2026-12-15"]')).not.toHaveAttribute('data-vc-date-disabled');
  });

  it('opening an empty field sets nothing; Done sets the time it shows (tomorrow 09:00 once today’s has passed)', () => {
    render(<Harness />);
    fireEvent.click(field());
    expect(value()).toBe('');
    expect(screen.getByRole('group', { name: 'Choose goes live at' })).toHaveTextContent('Wed, 16 Dec 2026, 09:00');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(value()).toBe('2026-12-16T08:00:00.000Z');
  });

  it('Clear empties it; Escape closes the picker without touching the value', () => {
    render(<Harness initial="2026-12-16T08:00:00.000Z" />);
    fireEvent.click(field());
    fireEvent.keyDown(screen.getByRole('group', { name: 'Choose goes live at' }), { key: 'Escape' });
    expect(screen.queryByRole('group', { name: 'Choose goes live at' })).toBeNull();
    expect(value()).toBe('2026-12-16T08:00:00.000Z');
    fireEvent.click(screen.getByRole('button', { name: 'Clear goes live at' }));
    expect(value()).toBe('');
  });

  it('a disabled field says why and does not open', () => {
    render(<Harness disabled />);
    expect(field()).toBeDisabled();
    expect(field()).toHaveTextContent('Already live');
  });
});

describe('DateTimeSelect — what review found', () => {
  it('Escape on the FIELD closes the picker, not the dialog around it; focus comes back to the field', () => {
    const dialogKeys = vi.fn();
    render(
      <div onKeyDown={(e) => dialogKeys(e.key)}>
        <Harness initial="2026-12-16T08:00:00.000Z" />
      </div>,
    );
    field().focus();
    fireEvent.click(field());
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(screen.queryByRole('group', { name: 'Choose goes live at' })).toBeNull();
    expect(dialogKeys).not.toHaveBeenCalled();
    // Closed, Escape is the dialog's again.
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(dialogKeys).toHaveBeenCalledWith('Escape');
    // A quick pick removes the control that had focus: it goes back to the field.
    fireEvent.click(field());
    fireEvent.click(screen.getByRole('button', { name: 'Monday, 09:00' }));
    expect(field()).toHaveFocus();
  });

  it('Done on an untouched picker writes nothing — seconds from an agent and the repeated autumn hour survive', () => {
    const onChange = vi.fn();
    // 01:30Z on 25 Oct 2026 is the SECOND 02:30 in Berlin; read back to the minute it would become the first.
    for (const stored of ['2026-12-16T08:00:30.250Z', '2026-10-25T01:30:00.000Z']) {
      const { unmount } = render(<DateTimeSelect label="Goes live at" value={stored} zone={ZONE} now={Date.parse('2026-10-01T00:00:00Z')} onChange={onChange} />);
      fireEvent.click(field());
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      unmount();
    }
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a time that has passed opens on its own day, selected — not on a greyed-out one', () => {
    render(<Harness initial="2026-12-10T08:00:00.000Z" />);
    fireEvent.click(field());
    const passed = document.querySelector('[data-vc-date="2026-12-10"]')!;
    expect(passed).toHaveAttribute('data-vc-date-selected');
    expect(passed).not.toHaveAttribute('data-vc-date-disabled');
    expect(document.querySelector('[data-vc-date="2026-12-09"]')).toHaveAttribute('data-vc-date-disabled');
  });

  it('23:59 keeps its minute when the hour moves (no 5-minute snapping)', () => {
    render(<Harness initial="2026-12-15T22:59:00.000Z" />);
    fireEvent.click(field());
    expect(document.querySelector<HTMLInputElement>('[data-vc-time-range="minute"] input')!.step).toBe('1');
    const hour = document.querySelector<HTMLInputElement>('[data-vc-time-range="hour"] input')!;
    hour.value = '22';
    act(() => void hour.dispatchEvent(new Event('input', { bubbles: true })));
    expect(value()).toBe('2026-12-15T21:59:00.000Z');
  });

  it('a screen reader hears what the field holds, or why it is off', () => {
    const { rerender } = render(<DateTimeSelect label="Goes live at" value="2026-12-16T08:00:00.000Z" zone={ZONE} now={NOW} onChange={() => {}} />);
    expect(field()).toHaveAccessibleDescription('Wed, 16 Dec 2026, 09:00, in 20 hours');
    rerender(<DateTimeSelect label="Goes live at" value="" zone={ZONE} now={NOW} onChange={() => {}} disabled disabledText="Already live" />);
    expect(field()).toHaveAccessibleDescription('Already live');
  });

  it('a field switched off while open does not spring open again when switched back on', () => {
    const props = { label: 'Goes live at', value: '', zone: ZONE, now: NOW, onChange: () => {} };
    const { rerender } = render(<DateTimeSelect {...props} />);
    fireEvent.click(field());
    rerender(<DateTimeSelect {...props} disabled />);
    rerender(<DateTimeSelect {...props} />);
    expect(screen.queryByRole('group', { name: 'Choose goes live at' })).toBeNull();
  });
});

describe('the take-down picker starts after the go-live', () => {
  it('opens a week after it, and days before it cannot be picked', () => {
    expect(takeDownStart(ZONE, NOW, '')).toEqual({ seed: '2026-12-16T09:00' });
    expect(takeDownStart(ZONE, NOW, '2026-12-18T08:00:00.000Z')).toEqual({ seed: '2026-12-25T09:00', minDay: '2026-12-18' });
    render(<DateTimeSelect label="Comes down at" value="" zone={ZONE} now={NOW} onChange={() => {}} {...takeDownStart(ZONE, NOW, '2026-12-18T08:00:00.000Z')} />);
    fireEvent.click(screen.getByRole('button', { name: 'Comes down at' }));
    expect(screen.getByRole('group', { name: 'Choose comes down at' })).toHaveTextContent('Fri, 25 Dec 2026, 09:00');
    expect(document.querySelector('[data-vc-date="2026-12-15"]')).toHaveAttribute('data-vc-date-disabled'); // today, too
    expect(document.querySelector('[data-vc-date="2026-12-17"]')).toHaveAttribute('data-vc-date-disabled');
    expect(document.querySelector('[data-vc-date="2026-12-18"]')).not.toHaveAttribute('data-vc-date-disabled');
  });
});

describe('the one-click times', () => {
  it('go-live: in an hour, tomorrow, Monday, the 1st — on the site clock', () => {
    expect(goLivePresets(ZONE, NOW)).toEqual([
      { label: 'In 1 hour', wall: '2026-12-15T14:00' },
      { label: 'Tomorrow, 09:00', wall: '2026-12-16T09:00' },
      { label: 'Monday, 09:00', wall: '2026-12-21T09:00' },
      { label: '1st of next month', wall: '2027-01-01T00:00' },
    ]);
    // "In 1 hour" rounds up to the next five minutes; on a Monday, "Monday" is next week's.
    expect(goLivePresets(ZONE, Date.parse('2026-12-21T07:02:00Z'))[0]!.wall).toBe('2026-12-21T09:05');
    expect(goLivePresets(ZONE, Date.parse('2026-12-21T07:02:00Z'))[2]!.wall).toBe('2026-12-28T09:00');
  });

  it('take-down: tonight, Sunday, and a week or 30 days after the go-live — never a time that has passed', () => {
    expect(takeDownPresets(ZONE, NOW, '').map((p) => `${p.label}=${p.wall}`)).toEqual([
      'Tonight, 23:59=2026-12-15T23:59',
      'Sunday, 23:59=2026-12-20T23:59',
      'In 1 week=2026-12-22T23:59',
    ]);
    // Nothing at or before the go-live: going live tomorrow, "Tonight" is out.
    expect(takeDownPresets(ZONE, NOW, '2026-12-16T08:00:00.000Z').map((p) => p.label)).toEqual([
      'Sunday, 23:59',
      '1 week after go-live',
      '30 days after go-live',
    ]);
    expect(takeDownPresets(ZONE, NOW, '2026-12-16T08:00:00.000Z')[1]!.wall).toBe('2026-12-23T09:00'); // 1 week after go-live
    // Going live after Sunday: "Sunday, 23:59" is out too.
    expect(takeDownPresets(ZONE, NOW, '2026-12-21T08:00:00.000Z').map((p) => p.label)).toEqual(['1 week after go-live', '30 days after go-live']);
    // On a Sunday, "Sunday, 23:59" IS tonight: offered once.
    expect(takeDownPresets(ZONE, Date.parse('2026-12-20T10:00:00Z'), '').map((p) => p.label)).toEqual(['Tonight, 23:59', 'In 1 week']);
    // At 23:59:30 on a Sunday, tonight has gone.
    expect(takeDownPresets(ZONE, Date.parse('2026-12-20T22:59:30Z'), '').map((p) => p.label)).toEqual(['In 1 week']);
  });

  it('a fresh picker shows 09:00 today, or tomorrow once that has passed', () => {
    expect(defaultWall(ZONE, Date.parse('2026-12-15T06:00:00Z'))).toBe('2026-12-15T09:00');
    expect(defaultWall(ZONE, NOW)).toBe('2026-12-16T09:00');
  });
});
