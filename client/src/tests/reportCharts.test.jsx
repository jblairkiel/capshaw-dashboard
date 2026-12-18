// Reports → the charts the two weekly reports are drawn with: what each one
// says in words (every value is printed or in a hover title, so nothing is
// hover-only), and what it does with nothing, one value, or a level week.
import { render, screen, within } from '@testing-library/react';
import { describe, test, expect } from 'vitest';
import {
  Delta, Sparkline, StatTile, Meter, Section, BulletRows, Columns, WeekdayColumns, RankedBars, RunningLine, StackedColumns, Heatmap, Table,
} from '../components/reports/charts';
import { change, changeCell, compactMoney, money, monthTick } from '../components/reports/format';

describe('the numbers', () => {
  test('a change is level within half a percent, and nothing to compare gives nothing', () => {
    expect(change(100, 0)).toBeNull();
    expect(change(null, 50)).toBeNull();
    expect(change(100.2, 100)).toEqual({ text: 'level', dir: 'flat' });
    expect(change(90, 100)).toEqual({ text: '10%', dir: 'down' });
    expect(changeCell(90, 100, false)).toEqual({ v: '▼ –10%', tone: 'good' });
    expect(changeCell(100, 100)).toEqual({ v: 'level' });
    expect(changeCell(1, null)).toEqual({ v: '—' });
  });

  test('money is shortened past ten thousand', () => {
    expect(compactMoney(null)).toBe('—');
    expect(compactMoney(9999)).toBe('$9,999');
    expect(compactMoney(12500)).toBe('$12.5K');
    expect(compactMoney(204589)).toBe('$205K');
    expect(money(undefined)).toBe('—');
    expect(monthTick('2026-03-01')).toBe('Mar');
    expect(monthTick('2026-03-15')).toBe('');
  });
});

describe('Delta', () => {
  test('up, down, level, or nothing to compare', () => {
    const { rerender, container } = render(<Delta now={120} then={100} against="last week" />);
    expect(container).toHaveTextContent('▲20% above last week');
    expect(container.firstChild).toHaveStyle({ color: '#006300' });
    rerender(<Delta now={80} then={100} against="last week" />);
    expect(container).toHaveTextContent('▼20% below last week');
    expect(container.firstChild).toHaveStyle({ color: '#d03b3b' });
    // When fewer is better, down is good.
    rerender(<Delta now={80} then={100} against="last week" upIsGood={false} />);
    expect(container.firstChild).toHaveStyle({ color: '#006300' });
    rerender(<Delta now={100} then={100} against="last week" />);
    expect(container).toHaveTextContent('level with last week');
    rerender(<Delta now={100} then={0} against="last year" />);
    expect(container).toHaveTextContent('no last year to compare');
  });
});

describe('Sparkline', () => {
  test('needs two weeks with a value, and marks this week', () => {
    const { container, rerender } = render(<Sparkline values={[0, 0, 5]} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<Sparkline values={[4, 0, 4, 4]} label="last 4 weeks" />);
    expect(screen.getByRole('img', { name: 'Trend, last 4 weeks: 4, 0, 4, 4' })).toBeInTheDocument();
    expect(screen.getByText('This week: 4')).toBeInTheDocument();
  });
});

describe('StatTile, Meter and Section', () => {
  test('a tile shows its value, note and trend; a hero tile is large', () => {
    render(<StatTile label="Giving" value="$4,338" note="this week" spark={<span>spark</span>} hero onPage><span>more</span></StatTile>);
    expect(screen.getByText('$4,338')).toHaveClass('text-5xl');
    expect(screen.getByText('this week')).toBeInTheDocument();
    expect(screen.getByText('spark')).toBeInTheDocument();
    expect(screen.getByText('more')).toBeInTheDocument();
  });

  test('a meter is capped at 100 and empty at nothing', () => {
    const { rerender } = render(<Meter value={140} />);
    expect(screen.getByRole('meter').firstChild).toHaveStyle({ width: '100%' });
    rerender(<Meter value={null} />);
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow', '0');
    expect(screen.getByRole('meter')).toBeEmptyDOMElement();
  });

  test('a section has a heading and an optional note', () => {
    render(<Section title="Guests">body</Section>);
    expect(screen.getByRole('heading', { name: 'Guests' }).closest('section')).toHaveTextContent('Guestsbody');
  });
});

describe('BulletRows', () => {
  test('this week as a bar, with the four weeks before as a tick when there is one', () => {
    render(<BulletRows rows={[{ label: 'AM', value: 200, ref: 180 }, { label: 'PM', value: 90 }]} />);
    expect(screen.getByTitle('AM: 200 this week, 180 on average the 4 weeks before')).toBeInTheDocument();
    const pm = screen.getByTitle('PM: 90 this week');
    expect(pm.children).toHaveLength(1);
  });
});

describe('Columns', () => {
  test('one column per value, the last highlighted, gaps for none, and an average line', () => {
    const { container } = render(<Columns values={[3, 0, 6]} labels={['Jan', '', 'Mar']} titles={['week 1']} average={4} format={n => `${n} people`} />);
    expect(screen.getByText('average 4 people')).toBeInTheDocument();
    expect(screen.getByTitle('week 1 3 people')).toHaveStyle({ background: '#c9ccd3' });
    expect(screen.getByTitle('Mar 6 people')).toHaveStyle({ background: '#2a78d6' });
    expect(container.querySelectorAll('.rounded-t-sm')).toHaveLength(2);
  });

  test('with no average, no average line', () => {
    render(<Columns values={[1]} />);
    expect(screen.queryByText(/average/)).not.toBeInTheDocument();
    expect(screen.getByTitle('1')).toBeInTheDocument();
  });
});

describe('WeekdayColumns', () => {
  test('names the busiest day', () => {
    render(<WeekdayColumns days={[1, 0, 5, 2, 0, 0, 0]} />);
    expect(screen.getByText('Busiest: Tuesday')).toBeInTheDocument();
    expect(screen.getByTitle('Tuesday: 5')).toHaveStyle({ background: '#2a78d6' });
  });

  test('a week with nobody names no busiest day', () => {
    render(<WeekdayColumns days={[0, 0, 0, 0, 0, 0, 0]} />);
    expect(screen.queryByText(/Busiest/)).not.toBeInTheDocument();
  });
});

describe('RankedBars', () => {
  test('each row with its value, formatted', () => {
    render(<RankedBars rows={[{ label: 'Jan', value: 21117 }, { label: 'Feb', value: 0 }]} format={compactMoney} />);
    expect(screen.getByTitle('Jan: $21.1K')).toBeInTheDocument();
    // A row of nothing still shows a sliver, not a blank.
    expect(screen.getByTitle('Feb: $0')).toHaveStyle({ width: '2%' });
  });
});

describe('RunningLine', () => {
  test('the running total, with last year to this date beside it', () => {
    render(<RunningLine values={[10, 30, 60]} compare={50} endLabel="$60" />);
    expect(screen.getByRole('img', { name: 'Running total, now $60' })).toBeInTheDocument();
    expect(screen.getByText('Last year by this date')).toBeInTheDocument();
    expect(screen.getByText(/last year by this date: \$50/)).toBeInTheDocument();
  });

  test('with nothing from last year, no comparison', () => {
    render(<RunningLine values={[5]} endLabel="$5" />);
    expect(screen.queryByText(/last year/i)).not.toBeInTheDocument();
  });
});

describe('StackedColumns', () => {
  test('two series by month with totals, and an empty month shows no total', () => {
    render(<StackedColumns rows={[{ month: 'Jan', a: 2, b: 3 }, { month: 'Feb', a: 0, b: 0 }, { month: 'Mar', a: 0, b: 4 }]}
      keys={['a', 'b']} names={['First time', 'Returning']} colors={['#111', '#222']} />);
    expect(screen.getByText('First time')).toBeInTheDocument();
    expect(screen.getByTitle('Jan: First time 2, Returning 3')).toHaveTextContent('5');
    expect(screen.getByTitle('Feb: First time 0, Returning 0')).toBeEmptyDOMElement();
    expect(screen.getByTitle('Mar: First time 0, Returning 4').querySelectorAll('div')).toHaveLength(1);
  });
});

describe('Heatmap', () => {
  test('a cell for each service each week, darker for more, and none where nobody came', () => {
    const weeks = [{ start: '2026-01-04', byService: { AM: 100, PM: 40 } }, { start: '2026-01-11', byService: { AM: 120 } }];
    render(<Heatmap weeks={weeks} services={['AM', 'PM']} />);
    expect(screen.getByTitle('PM, week of Jan 11: none')).toHaveStyle({ background: '#f2f1ed' });
    expect(screen.getByTitle('AM, week of Jan 11: 120')).toHaveStyle({ background: '#0d366b' });
    expect(screen.getByTitle('PM, week of Jan 4: 40')).toHaveStyle({ background: '#cde2fb' });
    expect(screen.getByText(/40.*120 people/)).toBeInTheDocument();
  });

  test('a year with no attendance at all still draws', () => {
    render(<Heatmap weeks={[{ start: '2026-01-04', byService: {} }]} services={['AM']} />);
    expect(screen.getByTitle('AM, week of Jan 4: none')).toBeInTheDocument();
  });
});

describe('Table', () => {
  test('says so when empty, using its own words or the default', () => {
    const { rerender } = render(<Table cols={[{ title: 'Name' }]} rows={[]} empty="Nobody yet." />);
    expect(screen.getByText('Nobody yet.')).toBeInTheDocument();
    rerender(<Table cols={[{ title: 'Name' }]} rows={[]} />);
    expect(screen.getByText('Nothing to show.')).toBeInTheDocument();
  });

  test('shows only the first rows when capped, and counts the rest; cells carry tone and weight', () => {
    render(<Table max={2} cols={[{ title: 'Name' }, { title: 'N', align: 'right' }]}
      rows={[['Ann', { v: 'up', tone: 'good' }], ['Bob', { v: 'down', tone: 'bad', bold: true }], ['Cy', null], ['Di', 1]]} />);
    expect(screen.getAllByRole('row')).toHaveLength(3);
    expect(screen.getByText('and 2 more')).toBeInTheDocument();
    expect(screen.getByText('up')).toHaveStyle({ color: '#006300' });
    expect(screen.getByText('down')).toHaveClass('font-semibold');
    expect(screen.getByText('down')).toHaveClass('text-right');
    expect(within(screen.getAllByRole('row')[0]).getByText('N')).toHaveClass('text-right');
  });

  test('a null cell is left blank', () => {
    render(<Table cols={[{ title: 'A' }, { title: 'B' }]} rows={[['x', null]]} />);
    expect(screen.getAllByRole('cell')[1]).toBeEmptyDOMElement();
  });
});
