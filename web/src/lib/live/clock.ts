/** Wall clock in Europe/Amsterdam: service date (YYYYMMDD) and seconds after local midnight. */
const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

export function amsClock(epochMs = Date.now()) {
  const p = Object.fromEntries(fmt.formatToParts(new Date(epochMs)).map((x) => [x.type, x.value]));
  const sec = Number(p.hour) * 3600 + Number(p.minute) * 60 + Number(p.second) + (epochMs % 1000) / 1000;
  return { ymd: `${p.year}${p.month}${p.day}`, sec };
}
