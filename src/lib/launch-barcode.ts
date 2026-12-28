// Showing the saved gym barcode for a few seconds when Valere starts, since
// opening it at the front desk is mostly about that.
import * as Linking from 'expo-linking';

import type { Barcode } from './barcode';
import { ownerBarcode } from './gym-barcode';

export const LAUNCH_SECONDS = 10;

/** True once this start of the app has had its turn. Coming back from the background keeps it, and so does Android rebuilding the screen; starting fresh doesn't. */
let used = false;

/** Whether a link asks for a particular screen, such as an invite to a group, instead of just opening the app. */
export function linkToScreen(url: string | null): boolean {
  const [, scheme, rest] = /^([a-z][a-z0-9+.-]*):\/\/([^?#]*)/i.exec(url ?? '') ?? [];
  // While developing, the app is opened by a link to the computer it is being built on.
  if (rest === undefined || rest.startsWith('expo-development-client')) return false;
  // valere://plan asks for a screen straight away. A web address names the site first.
  const screen = /^(https?|exps?)$/i.test(scheme) ? rest.replace(/^[^/]*/, '') : rest;
  return /[^/]/.test(screen.replace(/\/--(\/|$)/, '/'));
}

/**
 * The barcode to open with, asked once each time the app starts. Null when
 * there is nothing to show: none saved, nobody signed in, or a link that was
 * tapped is waiting for its own screen.
 */
export async function takeLaunchBarcode(): Promise<Barcode | null> {
  if (used) return null;
  used = true;
  const barcode = ownerBarcode();
  if (!barcode) return null;
  const url = await Linking.getInitialURL().catch(() => null);
  return linkToScreen(url) ? null : barcode;
}

/** Whole seconds left, counting the one under way: 10 down to 1, then 0 when it is time to close. Goes by the clock, so time spent outside the app counts. */
export function secondsLeft(openedAt: number, now: number): number {
  return Math.max(0, Math.min(LAUNCH_SECONDS, Math.ceil(LAUNCH_SECONDS - (now - openedAt) / 1000)));
}
