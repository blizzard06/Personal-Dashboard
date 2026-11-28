/**
 * Date and time fields that read the same everywhere in the app (en-GB, 24-hour), like the to-do
 * editor: phones get the native date picker (it follows the phone's own date format), desktops a
 * calendar popover showing "Sat 28 Nov 2026". Times always use the 24-hour TimePicker, never a
 * native time input (that shows AM/PM in some locales).
 */
import { TextInput } from '@mantine/core';
import { DatePickerInput, TimePicker } from '@mantine/dates';
import { useMediaQuery } from '@mantine/hooks';
import type { ReactNode } from 'react';
import { isValidISODate } from '../../domain/time';

export interface DateFieldProps {
  label: string;
  /** 'YYYY-MM-DD' or '' for none. */
  value: string;
  onChange: (value: string) => void;
  error?: ReactNode;
  description?: ReactNode;
  required?: boolean;
  disabled?: boolean;
  /** Earliest allowed day ('YYYY-MM-DD'). */
  min?: string;
  clearable?: boolean;
}

export function DateField({ label, value, onChange, error, description, required, disabled, min, clearable }: DateFieldProps) {
  const touch = useMediaQuery('(pointer: coarse)', false) ?? false;
  if (touch) {
    return (
      <TextInput
        type="date"
        label={label}
        value={value}
        min={min}
        onChange={(e) => onChange(e.currentTarget.value)}
        error={error}
        description={description}
        required={required}
        disabled={disabled}
      />
    );
  }
  return (
    <DatePickerInput
      label={label}
      placeholder="Pick a date"
      value={isValidISODate(value) ? value : null}
      onChange={(v) => onChange(typeof v === 'string' && isValidISODate(v) ? v : '')}
      valueFormat="ddd D MMM YYYY"
      firstDayOfWeek={1}
      minDate={min && isValidISODate(min) ? min : undefined}
      clearable={clearable}
      error={error}
      description={description}
      required={required}
      disabled={disabled}
      popoverProps={{ withinPortal: true }}
    />
  );
}

export function TimeField({ label, value, onChange, error }: { label: string; value: string; onChange: (v: string) => void; error?: ReactNode }) {
  return (
    <TimePicker
      label={label}
      format="24h"
      hoursInputLabel={`${label}: hours`}
      minutesInputLabel={`${label}: minutes`}
      value={value}
      onChange={(v) => onChange(v ? v.slice(0, 5) : '')}
      error={error}
    />
  );
}
