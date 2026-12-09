/**
 * Calendar events, by the scene's date (the time slider sets the hour). ?event=december|nye|kingsday
 * forces one whatever the date: December lights, New Year's Eve with the hour of the scene's clock, or
 * King's Day; ?event=none switches them all off (an ordinary night in December).
 */
import { sceneDate } from './state.svelte';

export type CityEvent = 'december' | 'nye' | 'kingsday' | 'none';
const EVENTS: CityEvent[] = ['december', 'nye', 'kingsday', 'none'];
const q = new URLSearchParams(location.search).get('event');
export const forcedEvent = EVENTS.includes(q as CityEvent) ? (q as CityEvent) : null;

/** December lights: Dec 1 – Jan 6 (Epiphany), and on New Year's Eve. */
export function decemberLights(d = sceneDate()): boolean {
  if (forcedEvent) return forcedEvent === 'december' || forcedEvent === 'nye';
  const m = d.getMonth();
  return m === 11 || (m === 0 && d.getDate() <= 6);
}

/** Minutes from New Year's midnight (−720..+720) when the date is Dec 31 or Jan 1, else null. */
function nyeMinutes(d: Date): number | null {
  const min = d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
  if (forcedEvent && forcedEvent !== 'nye') return null;
  if (forcedEvent === 'nye') return min >= 720 ? min - 1440 : min;
  if (d.getMonth() === 11 && d.getDate() === 31) return min - 1440;
  if (d.getMonth() === 0 && d.getDate() === 1) return min;
  return null;
}

/** How busy the fireworks are, 0..1: a build-up from 18:00 on Dec 31, all-out 00:00–00:30, gone by 02:00. */
export function fireworks(d = sceneDate()): number {
  const m = nyeMinutes(d);
  if (m === null || m < -360 || m >= 120) return 0;
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  if (m < -60) return lerp(0.03, 0.25, (m + 360) / 300);
  if (m < 0) return lerp(0.25, 0.5, (m + 60) / 60);
  if (m < 30) return 1;
  if (m < 60) return lerp(1, 0.25, (m - 30) / 30);
  return lerp(0.25, 0, (m - 60) / 60);
}

/** The first half hour of the new year: time to say so. */
export function happyNewYear(d = sceneDate()): boolean {
  const m = nyeMinutes(d);
  return m !== null && m >= 0 && m < 30;
}

/** Smoke left hanging over the city, 0..1: thickening from midnight, thinning out until 03:00. */
export function smoke(d = sceneDate()): number {
  const m = nyeMinutes(d);
  if (m === null || m < -60 || m >= 180) return 0;
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  if (m < 0) return lerp(0, 0.25, (m + 60) / 60);
  if (m < 40) return lerp(0.25, 1, m / 40);
  if (m < 120) return lerp(1, 0.4, (m - 40) / 80);
  return lerp(0.4, 0, (m - 120) / 60);
}

/** Seconds left in the old year during its last minute, else null. */
export function countdown(d = sceneDate()): number | null {
  const m = nyeMinutes(d);
  return m !== null && m >= -1 && m < 0 ? Math.ceil(-m * 60) : null;
}

/** King's Day in a year: April 27, or the 26th when the 27th is a Sunday. */
function kingsDayOf(year: number): Date {
  const d = new Date(year, 3, 27);
  if (d.getDay() === 0) d.setDate(26);
  return d;
}

/** King's Day ('day'), or Koningsnacht ('night': from 18:00 the evening before, Utrecht's big night out);
 *  else null. */
export function kingsDay(d = sceneDate()): 'day' | 'night' | null {
  if (forcedEvent) return forcedEvent === 'kingsday' ? 'day' : null;
  const k = kingsDayOf(d.getFullYear());
  if (d.getMonth() === k.getMonth() && d.getDate() === k.getDate()) return 'day';
  const eve = new Date(k);
  eve.setDate(k.getDate() - 1);
  return d.getMonth() === eve.getMonth() && d.getDate() === eve.getDate() && d.getHours() >= 18 ? 'night' : null;
}
