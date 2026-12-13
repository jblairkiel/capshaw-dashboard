import { useState } from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, test, expect, vi } from 'vitest';
import GuestServicePicker from '../components/GuestServicePicker';

const SERVICES = {
  everyday: [
    { label: 'Sun AM', name: 'Sunday AM Worship' },
    { label: 'Sun PM', name: 'Sunday PM Worship' },
    { label: 'Wed', name: 'Wednesday Bible Study' },
  ],
  other: ['Gospel Meeting', 'Singing'],
};

// The picker is controlled; this keeps its value the way a form would and
// records every value it hands back.
function Harness({ services = SERVICES, initial = '', compact, onChange = () => {} }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <GuestServicePicker services={services} value={value} compact={compact}
        onChange={v => { onChange(v); setValue(v); }} />
      <output aria-label="Saved service">{value}</output>
    </>
  );
}

const saved = () => screen.getByLabelText('Saved service').textContent;

describe('GuestServicePicker', () => {
  test('with no list to offer, it is a plain box that saves what is typed', () => {
    const onChange = vi.fn();
    render(<Harness services={null} onChange={onChange} />);
    const box = screen.getByRole('textbox', { name: 'Service' });
    expect(box).toHaveAttribute('placeholder', 'Which service');
    fireEvent.change(box, { target: { value: 'Youth rally' } });
    expect(onChange).toHaveBeenCalledWith('Youth rally');
    expect(saved()).toBe('Youth rally');
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
  });

  test('an empty list counts as no list', () => {
    render(<Harness services={{ everyday: [], other: [] }} />);
    expect(screen.getByRole('textbox', { name: 'Service' })).toBeInTheDocument();
  });

  test('the everyday services are one tap each; tapping the chosen one again clears it', () => {
    render(<Harness />);
    const group = screen.getByRole('group', { name: 'Everyday services' });
    expect(group).toHaveClass('grid-cols-3');
    const am = within(group).getByRole('button', { name: /Sun AM/ });
    expect(am).toHaveTextContent('Sunday AM Worship');   // the full name shows under the label

    fireEvent.click(am);
    expect(saved()).toBe('Sunday AM Worship');
    expect(am).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(within(group).getByRole('button', { name: /Wed/ }));
    expect(saved()).toBe('Wednesday Bible Study');
    expect(am).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(within(group).getByRole('button', { name: /Wed/ }));
    expect(saved()).toBe('');
  });

  test('compact shows only the short labels, and two services sit two across', () => {
    render(<Harness compact services={{ everyday: SERVICES.everyday.slice(0, 2), other: [] }} />);
    const group = screen.getByRole('group', { name: 'Everyday services' });
    expect(group).toHaveClass('grid-cols-2');
    expect(within(group).getByRole('button', { name: 'Sun AM' })).toHaveAttribute('title', 'Sunday AM Worship');
    expect(screen.queryByText('Sunday AM Worship')).not.toBeInTheDocument();
  });

  test('anything else on the list is chosen under Other, and can be set back to none', () => {
    render(<Harness />);
    const other = screen.getByRole('combobox', { name: 'Other service' });
    expect(within(other).getByRole('option', { name: 'Gospel meeting, singing, class…' })).toBeInTheDocument();

    fireEvent.change(other, { target: { value: 'Singing' } });
    expect(saved()).toBe('Singing');
    expect(other).toHaveValue('Singing');
    expect(within(other).getByRole('option', { name: '— none —' })).toBeInTheDocument();

    fireEvent.change(other, { target: { value: '' } });
    expect(saved()).toBe('');
  });

  test('"Something not on the list" opens a box for it, and an everyday tap closes it again', () => {
    render(<Harness initial="Sunday AM Worship" />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Other service' }), { target: { value: '__something-else__' } });
    expect(saved()).toBe('');
    const box = screen.getByRole('textbox', { name: 'Service not on the list' });
    fireEvent.change(box, { target: { value: 'VBS night' } });
    expect(saved()).toBe('VBS night');
    // While typing, no everyday service shows as chosen.
    screen.getAllByRole('button').forEach(b => expect(b).toHaveAttribute('aria-pressed', 'false'));

    fireEvent.click(screen.getByRole('button', { name: /Sun PM/ }));
    expect(saved()).toBe('Sunday PM Worship');
    expect(screen.queryByRole('textbox', { name: 'Service not on the list' })).not.toBeInTheDocument();
  });

  test('a service saved before that is not on the list opens in the typed box', () => {
    render(<Harness initial="Youth rally" />);
    expect(screen.getByRole('textbox', { name: 'Service not on the list' })).toHaveValue('Youth rally');
    expect(screen.getByRole('combobox', { name: 'Other service' })).toHaveValue('__something-else__');
  });

  test('a saved service that is on the list opens with it chosen', () => {
    render(<Harness initial="Gospel Meeting" />);
    expect(screen.queryByRole('textbox', { name: 'Service not on the list' })).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Other service' })).toHaveValue('Gospel Meeting');
  });

  test('a list with only other services still offers the picker', () => {
    render(<Harness services={{ other: ['Singing'] }} />);
    expect(screen.getByRole('group', { name: 'Everyday services' })).toBeEmptyDOMElement();
    expect(screen.getByRole('combobox', { name: 'Other service' })).toBeInTheDocument();
  });
});
