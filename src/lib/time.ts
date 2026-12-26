/** Shop time (Nepal), 12-hour clock: "26 Dec 2026, 3:45 PM". */
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kathmandu', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })
const upper = (text: string) => text.replace(/\b(am|pm)\b/, (half) => half.toUpperCase())
export const dateTime = (value: string | number | Date) => upper(clock.format(new Date(value)))
/** Just the time: "3:45 PM". */
const timeOnly = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kathmandu', hour: 'numeric', minute: '2-digit', hour12: true })
export const clockTime = (value: string | number | Date) => upper(timeOnly.format(new Date(value)))
