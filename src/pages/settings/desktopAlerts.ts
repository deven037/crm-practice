import { getValue, setValue } from '../../data/store';
import type { AppNotification } from '../../types';

/**
 * Desktop alerts (design/v3/mentions.html, decision 6): off until each person turns them on, for
 * this browser. They show while Harbor is open in a tab and the window is not in front.
 */

const key = (userId: string) => `desktopAlerts:${userId}`;

export const canAlert = () => typeof window !== 'undefined' && 'Notification' in window;
export const alertsOn = (userId: string) => canAlert() && getValue<boolean>(key(userId), false) && Notification.permission === 'granted';
export const alertsWanted = (userId: string) => getValue<boolean>(key(userId), false);

/** Turns alerts on (asking the browser once) or off. Returns whether they are on now, and why not. */
export async function setAlerts(userId: string, on: boolean): Promise<{ on: boolean; problem?: string }> {
  if (!on) { setValue(key(userId), false); return { on: false }; }
  if (!canAlert()) return { on: false, problem: 'This browser can’t show desktop alerts.' };
  let permission = Notification.permission;
  if (permission === 'default') permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    setValue(key(userId), false);
    return { on: false, problem: 'The browser blocked alerts for Harbor. Allow them in the browser’s site settings, then try again.' };
  }
  setValue(key(userId), true);
  return { on: true };
}

/** Shows one alert per new unread item; clicking it brings Harbor forward on the item's page. */
export function alertNew(items: AppNotification[], open: (link: string) => void) {
  for (const n of items.slice(0, 3)) {
    try {
      const shown = new Notification(n.text, { body: n.quote ?? '', tag: n.id });
      shown.onclick = () => { window.focus(); if (n.link) open(n.link); shown.close(); };
    } catch {
      // Some browsers allow alerts only from a service worker; the bell still has the item.
    }
  }
}
