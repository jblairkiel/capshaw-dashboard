import { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, test, expect } from 'vitest';
import PersonSections from '../components/PersonSections';
import ContactFields from '../components/ContactFields';
import { photoSummary, contactSummary, workSummary, datesSummary, worshipSummary } from '../lib/personSummaries';
import { EMPTY_WORK } from '../lib/work';

// The short list of parts on each person's card (Settings, Edit Member), the
// line each part shows while closed, and the grouped contact boxes.

describe('what each part says while closed', () => {
  test('photo', () => {
    expect(photoSummary({ has_own_photo: true, has_family_photo: true })).toBe('Own photo');
    expect(photoSummary({ has_family_photo: true })).toBe('Showing the family photo');
    expect(photoSummary({})).toBe('');
  });

  test('contact: the cell, else the home phone, and the email', () => {
    expect(contactSummary({ cell: '1', phone: '2', email: 'a@b.c' })).toBe('1 · a@b.c');
    expect(contactSummary({ phone: '2' })).toBe('2');
    expect(contactSummary({})).toBe('');
  });

  test('work and school', () => {
    expect(workSummary({ work: { ...EMPTY_WORK, occupation_title: 'Welder' } })).toBe('Welder');
    expect(workSummary({})).toBe('');
  });

  test('birthday and anniversary, by month and day', () => {
    expect(datesSummary({ dates: { birth_month: 3, birth_day: 14, birth_year: 1962, anniversary_month: 6, anniversary_day: 2 } }))
      .toBe('Birthday Mar 14 · Anniversary Jun 2');
    expect(datesSummary({ dates: { birth_month: 3 } })).toBe('');
    expect(datesSummary({})).toBe('');
  });

  test('worship preferences', () => {
    expect(worshipSummary({ worship: { preferences: { Usher: 'willing' } } })).toBe('Usher (Willing)');
    expect(worshipSummary({})).toBe('No worship preferences set');
  });
});

function Typing() {
  const [value, setValue] = useState('');
  return <input aria-label="Typing box" value={value} onChange={e => setValue(e.target.value)} />;
}

describe('PersonSections', () => {
  const parts = [
    { id: 'a', title: 'First part', summary: 'All filled in', body: <Typing /> },
    { id: 'b', title: 'Second part', summary: '', empty: 'Nothing here yet', body: <p>Second body</p> },
    null,
  ];

  test('every part starts closed, saying what it holds', () => {
    render(<PersonSections parts={parts} />);
    expect(screen.getByRole('button', { name: /^First part/ })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('All filled in')).toBeInTheDocument();
    expect(screen.getByText('Nothing here yet')).toBeInTheDocument();
    expect(screen.queryByLabelText('Typing box')).not.toBeInTheDocument();
  });

  test('a part opens to its form, and closing it keeps what was typed', () => {
    render(<PersonSections parts={parts} />);
    const first = screen.getByRole('button', { name: /^First part/ });
    fireEvent.click(first);
    expect(first).toHaveAttribute('aria-expanded', 'true');
    fireEvent.change(screen.getByLabelText('Typing box'), { target: { value: 'half done' } });

    fireEvent.click(first);
    expect(screen.queryByRole('textbox', { name: 'Typing box' })).not.toBeInTheDocument();
    fireEvent.click(first);
    expect(screen.getByLabelText('Typing box')).toHaveValue('half done');
  });

  test('a part can start open', () => {
    render(<PersonSections parts={parts} initial="b" />);
    expect(screen.getByRole('button', { name: /^Second part/ })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Second body')).toBeVisible();
  });
});

function Contact(props) {
  const [form, setForm] = useState(props.start);
  return <ContactFields {...props} form={form} onChange={(k, v) => setForm(f => ({ ...f, [k]: v }))} />;
}

const KEYS = ['name', 'cell', 'phone', 'email', 'address', 'city', 'state', 'zip', 'gender', 'notes'];
const RAY = { name: 'Ray Harris', cell: '', phone: '', email: '', address: '12 Oak St', city: 'Harvest', state: 'AL', zip: '35749', gender: '', notes: '' };

describe('ContactFields', () => {
  test('groups the boxes, and says who sees the notes', () => {
    render(<Contact keys={KEYS} start={RAY} />);
    expect(screen.getByRole('group', { name: 'Phone and email' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Address' })).toBeInTheDocument();
    expect(screen.getByLabelText('Cell phone')).toHaveAttribute('type', 'tel');
    expect(screen.getByLabelText('Zip')).toHaveValue('35749');
    expect(screen.getByLabelText('Notes for the church office')).toBeInTheDocument();
    expect(screen.getByText(/Only the people who look after the directory see this/)).toBeInTheDocument();
  });

  test('only the boxes asked for are shown', () => {
    render(<Contact keys={['name', 'email']} start={RAY} />);
    expect(screen.getByLabelText('Full name')).toHaveValue('Ray Harris');
    expect(screen.queryByRole('group', { name: 'Address' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Gender')).not.toBeInTheDocument();
  });

  test('an address on file can be one line, with Change to open it', () => {
    render(<Contact keys={KEYS} start={RAY} collapseAddress who="Ray Harris" />);
    expect(screen.getByText('12 Oak St, Harvest, AL 35749')).toBeInTheDocument();
    expect(screen.queryByLabelText('Street address')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    expect(screen.getByLabelText('Street address')).toHaveValue('12 Oak St');
    expect(screen.getByText(/changes the address for Ray only/)).toBeInTheDocument();
  });

  test('with no address yet, the boxes are open', () => {
    render(<Contact keys={KEYS} start={{ ...RAY, address: '', city: '', state: '', zip: '' }} collapseAddress />);
    expect(screen.getByLabelText('Street address')).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Change' })).not.toBeInTheDocument();
  });

  test('the gender hint shows only when asked for and editable', () => {
    const { rerender } = render(<Contact keys={KEYS} start={RAY} genderHint />);
    expect(screen.getByText(/men of the congregation can sign up/)).toBeInTheDocument();
    rerender(<Contact keys={KEYS} start={RAY} genderHint disabled />);
    expect(screen.queryByText(/men of the congregation can sign up/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Gender')).toBeDisabled();
  });
});
