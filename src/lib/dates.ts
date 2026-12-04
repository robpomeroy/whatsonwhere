const UK_TIMEZONE = 'Europe/London';

const ukDatePartsFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: UK_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const ukTimePartsFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: UK_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const ukShortDateFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: UK_TIMEZONE,
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});

const ukFullDateFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: UK_TIMEZONE,
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

/**
 * Parses an XMLTV timestamp (e.g. "20261203073500 +0000") into a UTC ISO string.
 * Validates calendar, clock, and UTC offset ranges.
 */
export function parseXmltvTimestamp(raw: string): string {
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-]\d{4}))?$/.exec(raw.trim());
  if (!match) {
    throw new Error(`Invalid XMLTV timestamp: "${raw}"`);
  }

  const [, yearStr, monthStr, dayStr, hourStr, minuteStr, secondStr, offsetStr = '+0000'] = match;
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const hour = Number(hourStr);
  const minute = Number(minuteStr);
  const second = Number(secondStr);

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    throw new Error(`Out-of-range XMLTV timestamp: "${raw}"`);
  }

  const sign = offsetStr[0] === '-' ? -1 : 1;
  const offsetHours = Number(offsetStr.slice(1, 3));
  const offsetMinutes = Number(offsetStr.slice(3, 5));
  if (offsetHours > 14 || offsetMinutes > 59) {
    throw new Error(`Invalid XMLTV UTC offset: "${raw}"`);
  }

  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(utcGuess);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new Error(`Non-existent calendar date in XMLTV timestamp: "${raw}"`);
  }

  const totalOffsetMs = sign * (offsetHours * 60 + offsetMinutes) * 60_000;
  return new Date(utcGuess - totalOffsetMs).toISOString();
}

/**
 * Returns the UK local calendar date (YYYY-MM-DD) for an ISO timestamp or Date.
 */
export function getUkDateKey(input: string | Date): string {
  const date = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const parts = ukDatePartsFormatter.formatToParts(date);
  const year = parts.find((p) => p.type === 'year')!.value;
  const month = parts.find((p) => p.type === 'month')!.value;
  const day = parts.find((p) => p.type === 'day')!.value;
  return `${year}-${month}-${day}`;
}

/**
 * Formats an ISO timestamp in 12-hour UK local time with am/pm (e.g. "7:35 am").
 */
export function formatTime12h(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const parts = ukTimePartsFormatter.formatToParts(date);
  const hour24 = Number(parts.find((p) => p.type === 'hour')!.value);
  const minute = parts.find((p) => p.type === 'minute')!.value;
  const period = hour24 >= 12 ? 'pm' : 'am';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${minute} ${period}`;
}

/**
 * Formats the duration between two ISO timestamps (e.g. "10 min", "1 hr 15 min").
 */
export function formatDuration(startIso: string, stopIso: string): string {
  const startMs = new Date(startIso).getTime();
  const stopMs = new Date(stopIso).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(stopMs)) {
    return '';
  }

  const diffMs = Math.max(0, stopMs - startMs);
  const totalMinutes = Math.round(diffMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours === 0) {
    return `${minutes} min`;
  }
  if (minutes === 0) {
    return `${hours} hr`;
  }
  return `${hours} hr ${minutes} min`;
}

function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const utc = new Date(Date.UTC(y!, m! - 1, d! + deltaDays));
  return utc.toISOString().slice(0, 10);
}

/**
 * Formats a YYYY-MM-DD date key with day name and Yesterday/Today/Tomorrow where applicable.
 */
export function formatDayLabel(dateKey: string, todayKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) {
    return dateKey;
  }
  const noonUtc = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12));
  if (Number.isNaN(noonUtc.getTime())) {
    return dateKey;
  }
  const shortDate = ukShortDateFormatter.format(noonUtc).replace(',', '');

  if (dateKey === todayKey) {
    return `Today (${shortDate})`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(todayKey)) {
    if (dateKey === addDaysToDateKey(todayKey, -1)) {
      return `Yesterday (${shortDate})`;
    }
    if (dateKey === addDaysToDateKey(todayKey, 1)) {
      return `Tomorrow (${shortDate})`;
    }
  }
  return shortDate;
}

/**
 * Formats a generation/update timestamp in UK local date and 12-hour am/pm time.
 */
export function formatUpdatedAt(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return `${ukFullDateFormatter.format(date)} at ${formatTime12h(isoString)}`;
}
