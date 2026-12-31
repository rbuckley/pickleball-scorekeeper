// localStorage persistence: one JSON document, written on every change.
import { emptyData, normalize } from './model.js';

export const KEY = 'pickleball-scorekeeper:data';

export function load() {
  let raw;
  try { raw = localStorage.getItem(KEY); } catch {
    return { data: emptyData(), error: 'This browser is blocking storage, so games will not be saved.' };
  }
  if (!raw) return { data: emptyData(), error: '' };
  try { return { data: normalize(JSON.parse(raw)), error: '' }; } catch {
    // Keep the unreadable copy: the next save overwrites KEY.
    try { localStorage.setItem(`${KEY}:unreadable`, raw); } catch { /* nothing more to do */ }
    return { data: emptyData(), error: 'Saved games could not be read. Restore a backup from the Games tab.' };
  }
}

export function save(data) {
  try { localStorage.setItem(KEY, JSON.stringify(data)); return true; } catch { return false; }
}

// Once this phone's own games have been copied to the shared list.
export function clearLocal() {
  try { localStorage.removeItem(KEY); } catch { /* nothing stored */ }
}
