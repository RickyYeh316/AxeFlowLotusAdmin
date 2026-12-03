'use client';

import { createContext, useContext, useState } from 'react';
import type { User } from 'firebase/auth';

const listIds = ['dispatch', 'drivers', 'users', 'orders', 'marketing', 'couponSettlement'] as const;
type ListId = typeof listIds[number];
type Sort<K extends string> = { key: K; direction: 'ascending' | 'descending' };
export const SortSession = createContext<string | null>(null);

export function sortSessionFor(user: User) {
  return JSON.stringify([user.uid, user.metadata?.lastSignInTime]);
}

function storageKey(session: string, list: ListId) {
  return 'lotus.listSort.' + session + '.' + list;
}

export function clearListSorts(session: string) {
  try {
    for (const list of listIds) localStorage.removeItem(storageKey(session, list));
  } catch {
    // Browser storage may be disabled.
  }
}

export function useListSort<K extends string>(list: ListId, keys: readonly K[], initial: Sort<K>): readonly [Sort<K>, (value: Sort<K>) => void];
export function useListSort<K extends string>(list: ListId, keys: readonly K[], initial: null): readonly [Sort<K> | null, (value: Sort<K>) => void];
export function useListSort<K extends string>(list: ListId, keys: readonly K[], initial: Sort<K> | null) {
  const session = useContext(SortSession);
  const key = session && storageKey(session, list);
  const [sort, setSort] = useState<Sort<K> | null>(() => {
    if (key) {
      try {
        const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
        if (saved && keys.includes(saved.key) && (saved.direction === 'ascending' || saved.direction === 'descending')) {
          return { key: saved.key, direction: saved.direction };
        }
      } catch {
        // Use the page default if the preference cannot be read.
      }
    }
    return initial;
  });
  function select(value: Sort<K>) {
    setSort(value);
    if (key) {
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch {
        // Keep sorting available even without persistent storage.
      }
    }
  }
  return [sort, select] as const;
}
