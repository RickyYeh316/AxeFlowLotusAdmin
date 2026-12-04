'use client';

import { createContext, useContext, useState } from 'react';
import type { User } from 'firebase/auth';

const listIds = ['dispatch', 'drivers', 'users', 'orders', 'marketing', 'couponSettlement'] as const;
type ListId = typeof listIds[number];
type Sort<K extends string> = { key: K; direction: 'ascending' | 'descending' };
export const pageSizes = [10, 20, 50, 100] as const;
export const ListPreferenceSession = createContext<string | null>(null);

export function listSessionFor(user: User) {
  return JSON.stringify([user.uid, user.metadata?.lastSignInTime]);
}

type Preference = 'listSort' | 'listPageSize';

function storageKey(session: string, list: ListId, preference: Preference) {
  return 'lotus.' + preference + '.' + session + '.' + list;
}

export function clearListPreferences(session: string) {
  try {
    for (const list of listIds) {
      localStorage.removeItem(storageKey(session, list, 'listSort'));
      if (list !== 'dispatch') localStorage.removeItem(storageKey(session, list, 'listPageSize'));
    }
  } catch {
    // Browser storage may be disabled.
  }
}

function useListPreference<T>(list: ListId, preference: Preference, initial: T, restore: (saved: unknown) => T) {
  const session = useContext(ListPreferenceSession);
  const key = session && storageKey(session, list, preference);
  const [value, setValue] = useState<T>(() => {
    if (key) {
      try {
        return restore(JSON.parse(localStorage.getItem(key) ?? 'null'));
      } catch {
        // Use the page default if the preference cannot be read.
      }
    }
    return initial;
  });

  function select(next: T) {
    setValue(next);
    if (key) {
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // The control still works when browser storage is unavailable.
      }
    }
  }
  return [value, select] as const;
}

export function useListPageSize(list: Exclude<ListId, 'dispatch'>) {
  return useListPreference<number>(list, 'listPageSize', pageSizes[0],
    saved => pageSizes.find(size => size === saved) ?? pageSizes[0]);
}

export function useListSort<K extends string>(list: ListId, keys: readonly K[], initial: Sort<K>): readonly [Sort<K>, (value: Sort<K>) => void];
export function useListSort<K extends string>(list: ListId, keys: readonly K[], initial: null): readonly [Sort<K> | null, (value: Sort<K>) => void];
export function useListSort<K extends string>(list: ListId, keys: readonly K[], initial: Sort<K> | null): readonly [Sort<K> | null, (value: Sort<K>) => void] {
  return useListPreference<Sort<K> | null>(list, 'listSort', initial, saved => {
    if (saved && typeof saved === 'object' && 'key' in saved && 'direction' in saved) {
      const key = keys.find(field => field === saved.key);
      if (key && (saved.direction === 'ascending' || saved.direction === 'descending')) {
        return { key, direction: saved.direction };
      }
    }
    return initial;
  });
}
