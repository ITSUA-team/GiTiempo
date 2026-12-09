import type { InvoiceListItem, InvoiceStatus } from '@gitiempo/shared';
import type { DateRangeValue } from '@gitiempo/web-shared';
import { getLocalDateKey } from '@gitiempo/web-shared/time';

export interface InvoicesTableFilters {
  search: string;
  projectId: string | null;
  status: InvoiceStatus | null;
  dateFrom: string | null;
  dateTo: string | null;
}

export interface InvoicesTableFilterUpdate {
  search?: string;
  projectId?: string | null;
  status?: InvoiceStatus | null;
  dateFrom?: string | null;
  dateTo?: string | null;
}

export interface InvoicesTableFilterOptions {
  projects: Array<{ id: string; name: string }>;
  statuses: Array<{ value: InvoiceStatus; label: string }>;
}

export type InvoicesTableRow = InvoiceListItem;

export const INVOICE_STATUS_OPTIONS: Array<{
  value: InvoiceStatus;
  label: string;
}> = [
  { label: 'Draft', value: 'draft' },
  { label: 'Sent', value: 'sent' },
  { label: 'Paid', value: 'paid' },
];

/** Shared DateRangePicker model for the Period filter (complete ranges or null). */
export type InvoicesPeriodRangeValue = DateRangeValue;

// The picker keeps partial selections internal, so the list endpoint never
// receives dateFrom/dateTo alone.
// Date-only API bounds are parsed as local calendar days so the picker shows
// the same days the filter keys encode.
export function toInvoicesPeriodRange(
  dateFrom: string | null,
  dateTo: string | null,
): InvoicesPeriodRangeValue {
  if (!dateFrom || !dateTo) {
    return null;
  }

  return [new Date(`${dateFrom}T00:00:00`), new Date(`${dateTo}T00:00:00`)];
}

// The picker emits complete [Date, Date] pairs or null to this filter;
// open-ended bounds only exist in the widened picker model, so a missing
// bound leaves its filter key untouched.
export function fromInvoicesPeriodRange(
  value: InvoicesPeriodRangeValue,
): Pick<InvoicesTableFilterUpdate, 'dateFrom' | 'dateTo'> {
  if (!value) {
    return { dateFrom: null, dateTo: null };
  }

  return {
    dateFrom: value[0] ? getLocalDateKey(value[0]) : undefined,
    dateTo: value[1] ? getLocalDateKey(value[1]) : undefined,
  };
}

const invoicePeriodFormatter = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

export function formatInvoicePeriod(dateFrom: string, dateTo: string): string {
  return invoicePeriodFormatter
    .formatRangeToParts(
      new Date(`${dateFrom}T00:00:00Z`),
      new Date(`${dateTo}T00:00:00Z`),
    )
    .map(({ type, value }) => {
      if (type === 'day') return value.padStart(2, '0');
      return value.includes('–') ? '–' : value;
    })
    .join('');
}
