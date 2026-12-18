// Reports → the Weekly Analytical Report on the page, rendered on its own
// from a real report built from the sample data (server/lib/weeklyReport.js):
// the week, with names, and the year so far — and what each part says when
// there is nothing to show.
import { render, screen, within } from '@testing-library/react';
import { describe, test, expect } from 'vitest';
import { AnalyticalWeek, AnalyticalYear } from '../components/reports/AnalyticalReport';
import REPORT from './fixtures/weeklyReport.json';

const copy = o => JSON.parse(JSON.stringify(o));
const section = title => screen.getByRole('heading', { name: title }).closest('section');

describe('the week', () => {
  test('attendance against the weeks before, with a change marked up or down', () => {
    render(<AnalyticalWeek week={REPORT.week} />);
    const att = section('Attendance');
    const bibleStudy = within(att).getByText('Sunday Bible Study').closest('tr');
    // 96 against an average of 63 is 52% up, and nothing last year to compare.
    expect(bibleStudy).toHaveTextContent('Sunday Bible Study9663▲ +52%—');
    expect(within(bibleStudy).getByText('▲ +52%')).toHaveStyle({ color: '#006300' });
  });

  test('the contribution, roll calls, guests, members missing, and open serving jobs', () => {
    render(<AnalyticalWeek week={REPORT.week} />);
    expect(section('Contribution')).toHaveTextContent('This week$4,338');
    expect(section('Contribution')).toHaveTextContent('Average of the 4 weeks before$4,691');
    expect(within(section('Contribution')).getByText('▼ –8%')).toHaveStyle({ color: '#d03b3b' });
    expect(section('Member roll call')).toHaveTextContent('Nov 8 · Sunday AM Worship13 / 2357%');
    const guests = section('Guests (3)');
    expect(guests).toHaveTextContent('3 first time · 0 returning');
    expect(within(guests).getByText('Nyssa Thornbury').closest('tr')).toHaveTextContent('Nyssa ThornburyNov 8 · Sunday Bible StudyFirst time—Madison, AL');
    expect(section('Members missing 3 or more in a row')).toHaveTextContent('Verity Westmarch3 in a rowNov 4');
    expect(within(section('Serving: 27 of 30 jobs filled')).getByText('Closing Prayer')).toHaveStyle({ color: '#b45309' });
  });

  test('meetings, the songs sung with who led them, follow-ups and verses said', () => {
    render(<AnalyticalWeek week={REPORT.week} />);
    expect(section('Group meetings')).toHaveTextContent('North Harvest (sample): Fellowship meal');
    expect(section('Songs sung')).toHaveTextContent('Nov 8 · AM · led by Verity Pinecroft');
    expect(section('Songs sung')).toHaveTextContent(/Our God He Is Alive · There Is a Habitation/);
    expect(section('Guest follow-ups')).toHaveTextContent('0 started, 1 reached, 0 could not be reached, 4 still open. Memory verses said in class: 11.');
  });

  test('the week on the portal: use, each day, pages, what members did, record keepers and who has been away', () => {
    render(<AnalyticalWeek week={REPORT.week} />);
    expect(section('On the portal')).toHaveTextContent('29 have an account');
    expect(section('On the portal')).toHaveTextContent('Members who used the portal1110');
    expect(section('Each day')).toHaveTextContent('Sun, Nov 831213');
    expect(section('Pages opened')).toHaveTextContent('Upcoming Service169');
    expect(section('Records kept, by area')).toHaveTextContent('67 changes');
    expect(section('Records kept, by area')).toHaveTextContent('Attendance28');
    expect(section('Busiest record keepers')).toHaveTextContent('Ulric Umberfield134');
    expect(section('Inactive 30+ days (6)')).toHaveTextContent('Jarrah FarrowdaleAug 27');
    expect(section('Busiest days')).toHaveTextContent('Busiest: Sunday');
  });

  test('a quiet week says so in every part', () => {
    const week = copy(REPORT.week);
    Object.assign(week, { meetings: [], songs: [] });
    week.attendance.services = [];
    week.roll.rolls = []; week.roll.missing = [];
    week.guests = { visits: 0, firstTime: 0, returning: 0, list: [] };
    week.serving = { jobs: 0, filled: 0, open: [] };
    Object.assign(week.portal, { pages: [], keepers: [], changesByArea: [], inactive: [], inactiveCount: null });
    render(<AnalyticalWeek week={week} />);
    expect(screen.getByText('No attendance recorded this week.')).toBeInTheDocument();
    expect(screen.getByText('No roll call was taken this week.')).toBeInTheDocument();
    expect(screen.getByText('No guests recorded this week.')).toBeInTheDocument();
    expect(screen.getByText('Nobody has missed three in a row.')).toBeInTheDocument();
    expect(screen.getByText('Nothing on the serving schedule this week.')).toBeInTheDocument();
    expect(screen.getByText('No group meetings this week.')).toBeInTheDocument();
    expect(screen.getByText('No songs recorded yet.')).toBeInTheDocument();
    expect(screen.getByText('No pages counted yet.')).toBeInTheDocument();
    expect(screen.getByText('Nothing changed.')).toBeInTheDocument();
    expect(screen.getByText('Nobody made a change.')).toBeInTheDocument();
    expect(screen.getByText('Every member has used the portal in the last 30 days.')).toBeInTheDocument();
    expect(section('On the portal')).toHaveTextContent('Inactive 30+ days—');
  });

  test('every serving job filled, a guest who came back, a roll with nobody marked, and inactivity not yet counted', () => {
    const week = copy(REPORT.week);
    week.serving = { jobs: 4, filled: 4, open: [] };
    week.guests.list = [{ name: 'Rowan Ashby', date: '2026-11-11', service: 'Wednesday', invitedBy: 'Lily Bell', place: '', firstTime: false }];
    week.roll.rolls = [{ date: '2026-11-11', service: 'Wednesday', present: 0, marked: 0 }];
    week.roll.missing = [{ name: 'Old Timer', missed: 5, lastPresent: null }];
    week.songs = [{ id: 9, iso: '2026-11-11', service: 'Wednesday', leader: '', songs: ['Amazing Grace'] }];
    week.portal.inactive = null;
    render(<AnalyticalWeek week={week} />);
    expect(screen.getByText('Every job was filled.')).toBeInTheDocument();
    expect(screen.getByText('Rowan Ashby').closest('tr')).toHaveTextContent('ReturningLily Bell—');
    expect(section('Member roll call')).toHaveTextContent('0 / 0—');
    expect(section('Members missing 3 or more in a row')).toHaveTextContent('Old Timer5 in a rownot this year');
    expect(section('Songs sung')).toHaveTextContent(/^Songs sungNov 11 · WednesdayAmazing Grace$/);
    expect(section('Inactive 30+ days')).toHaveTextContent('Listed once the portal has counted 30 days of visits.');
  });

  test('a member never seen on the portal is listed as such', () => {
    const week = copy(REPORT.week);
    week.portal.inactive = [{ name: 'Never Seen', lastVisit: null }];
    render(<AnalyticalWeek week={week} />);
    expect(section('Inactive 30+ days (1)')).toHaveTextContent('Never Seennot since counting began');
  });
});

describe('the year so far', () => {
  test('attendance by service, each week as a heatmap, and contributions by month', () => {
    render(<AnalyticalYear year={REPORT.year} />);
    expect(section('Attendance by service')).toHaveTextContent('Sunday Bible Study6913445');
    expect(section('Every week, every service')).toHaveTextContent('darker means more people');
    expect(within(section('Every week, every service')).getAllByRole('row').length).toBe(REPORT.year.attendance.serviceNames.length + 1);
    const giving = section('Contributions by month');
    expect(giving).toHaveTextContent('$204,590 so far');
    expect(giving).toHaveTextContent('Jan$21.1K');
    expect(giving).toHaveTextContent('Weekly average $4,546 · last year to this date $196,808');
  });

  test('guests and roll call, top songs, groups, serving and follow-ups', () => {
    render(<AnalyticalYear year={REPORT.year} />);
    expect(section('Guests and roll call by month')).toHaveTextContent('20% of guests came back');
    expect(section('Guests and roll call by month')).toHaveTextContent('Jan00—');
    expect(section('Ten most-sung songs')).toHaveTextContent('9 different in 17 services');
    expect(section('Ten most-sung songs')).toHaveTextContent('How Great Thou Art11');
    expect(section('Group meetings by group')).toHaveTextContent('North Harvest (sample)10248');
    expect(section('Serving and follow-ups')).toHaveTextContent('Serving: 359 of 390 jobs filled (92%) by 15 men. Follow-ups: 11 finished, 7 reached (64%). Memory verses said in class: 46.');
  });

  test('the year on the portal: month by month, each week since counting began, pages and what members did', () => {
    render(<AnalyticalYear year={REPORT.year} />);
    expect(section('Month by month')).toHaveTextContent('visits and pages counted since Jun 7');
    expect(section('Month by month')).toHaveTextContent('Nov1538107129');
    expect(section('Members on the portal, each week')).toHaveTextContent('average 8');
    expect(section('Pages opened')).toHaveTextContent(`${REPORT.year.portal.pageViews} in all`);
    expect(section('What members did this year')).toHaveTextContent('Bible Quiz games69');
    expect(section('Records kept, by area')).toHaveTextContent('1,400 changes');
  });

  test('before the portal counted visits, says so, and a month with none shows a dash', () => {
    const year = copy(REPORT.year);
    year.portal.since = null;
    year.portal.weeklyAverage = 0;
    year.portal.byMonth = [{ month: 'Jan', members: 0, visits: 0, opens: 0, changes: 3 }];
    year.groups.byGroup = [];
    render(<AnalyticalYear year={year} />);
    expect(section('Month by month')).toHaveTextContent('visits not counted yet');
    expect(section('Month by month')).toHaveTextContent('Jan———3');
    expect(section('Members on the portal, each week')).toHaveTextContent('Not counted yet.');
    expect(screen.getByText('No group meetings yet.')).toBeInTheDocument();
  });
});
