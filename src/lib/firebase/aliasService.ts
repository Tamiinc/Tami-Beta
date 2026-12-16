import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  setDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db } from './config';
import type { ContactAlias } from '@/src/types/tami';

/**
 * Subscribes strictly to the signed-in owner's private contact aliases (`Tên gợi nhớ`).
 * Stored under `users/{ownerUid}/contact_aliases/{contactUid}`; never visible or pushed to contacts.
 */
export function subscribeContactAliases(
  ownerUid: string,
  onChange: (aliases: Record<string, ContactAlias>) => void
): Unsubscribe {
  if (!ownerUid || ownerUid.startsWith('user-')) {
    onChange({});
    return () => {};
  }

  return onSnapshot(
    collection(db, 'users', ownerUid, 'contact_aliases'),
    (snap) => {
      const map: Record<string, ContactAlias> = {};
      for (const d of snap.docs) {
        const data = d.data();
        if (typeof data.alias === 'string' && data.alias.trim()) {
          map[d.id] = {
            contactUid: String(data.contactUid || d.id),
            alias: data.alias.trim(),
            originalName:
              typeof data.originalName === 'string' ? data.originalName : undefined,
            createdAtMs: typeof data.createdAtMs === 'number' ? data.createdAtMs : Date.now(),
            updatedAtMs: typeof data.updatedAtMs === 'number' ? data.updatedAtMs : Date.now(),
          };
        }
      }
      onChange(map);
    },
    () => onChange({})
  );
}

/**
 * Sets or updates a private nickname (`Tên gợi nhớ`) visible ONLY to `ownerUid`.
 */
export async function setContactAlias(
  ownerUid: string,
  contactUid: string,
  alias: string,
  originalName?: string
): Promise<ContactAlias> {
  await auth.authStateReady();
  const effectiveOwner = auth.currentUser?.uid || ownerUid;
  if (!effectiveOwner || !contactUid || effectiveOwner === contactUid) {
    throw new Error('Không thể đặt tên gợi nhớ cho chính mình.');
  }
  const cleanAlias = alias.trim().slice(0, 80);
  if (!cleanAlias) {
    throw new Error('Tên gợi nhớ không được để trống.');
  }
  const now = Date.now();
  const record: ContactAlias = {
    contactUid,
    alias: cleanAlias,
    originalName: (originalName || '').slice(0, 100),
    createdAtMs: now,
    updatedAtMs: now,
  };
  await setDoc(doc(db, 'users', effectiveOwner, 'contact_aliases', contactUid), record);
  return record;
}

/**
 * Deletes a private nickname and restores the contact's original profile name.
 */
export async function removeContactAlias(
  ownerUid: string,
  contactUid: string
): Promise<void> {
  await auth.authStateReady();
  const effectiveOwner = auth.currentUser?.uid || ownerUid;
  if (!effectiveOwner || !contactUid) return;
  await deleteDoc(doc(db, 'users', effectiveOwner, 'contact_aliases', contactUid));
}
