/**
 * Browser persistence layer.
 *
 * The whole HRMS runs client-side, so the database lives in localStorage under
 * one key and uploaded files live in a second key keyed by blob id. Keeping
 * document payloads out of the main record avoids re-serialising megabytes of
 * base64 on every state change.
 */

import { payDayFor } from '../domain/payroll';
import type { Database } from '../types';
import { buildSeedDatabase, DATA_VERSION } from '../lib/seed';
import { addDays, todayISO } from '../lib/utils';

export const DEFAULT_PERSON = 'emp_001';
export const GUIDE_KEY = 'demo-payroll-guide';

/** Demo dates follow the calendar, so data older than a few days is rebuilt. */
function isStale(db: Database): boolean {
  const today = todayISO();
  const half = (iso: string) => `${iso.slice(0, 7)}-${Number(iso.slice(8)) > 15 ? 2 : 1}`;
  return db.version !== DATA_VERSION || !db.seededOn || half(db.seededOn) !== half(today) || db.seededOn < addDays(today, -5);
}

const DB_KEY = 'demo-payroll-db';
const BLOB_KEY = 'demo-payroll-files';
const SESSION_KEY = 'demo-payroll-person';

export class StorageQuotaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StorageQuotaError';
  }
}

function isQuotaError(err: unknown): boolean {
  return (
    err instanceof DOMException &&
    (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED')
  );
}

export function loadDatabase(): Database {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Database;
      if (parsed && Array.isArray(parsed.employees) && parsed.employees.length > 0 && !isStale(parsed)) {
        const today = todayISO();
        const payrollRuns = parsed.payrollRuns.map((r) => (r.status === 'paid' ? r : { ...r, payDate: payDayFor(r, parsed.holidays, today) }));
        return { ...parsed, payrollRuns };
      }
    }
  } catch {
    // Corrupted payload — fall through and reseed rather than dead-ending the app.
  }
  const seeded = buildSeedDatabase();
  saveDatabase(seeded);
  return seeded;
}

export function saveDatabase(db: Database): void {
  try {
    localStorage.setItem(DB_KEY, JSON.stringify(db));
  } catch (err) {
    if (isQuotaError(err)) {
      throw new StorageQuotaError(
        'Browser storage is full. Remove some uploaded documents or reset the demo data.',
      );
    }
    throw err;
  }
}

export function resetDatabase(): Database {
  localStorage.removeItem(DB_KEY);
  localStorage.removeItem(BLOB_KEY);
  const fresh = buildSeedDatabase();
  saveDatabase(fresh);
  return fresh;
}

export function clearAllData(): void {
  localStorage.removeItem(DB_KEY);
  localStorage.removeItem(BLOB_KEY);
  localStorage.removeItem(SESSION_KEY);
}

/* ------------------------------------------------------------- blob store */

type BlobMap = Record<string, string>;

function readBlobs(): BlobMap {
  try {
    return JSON.parse(localStorage.getItem(BLOB_KEY) || '{}') as BlobMap;
  } catch {
    return {};
  }
}

export function putBlob(key: string, dataUrl: string): void {
  const blobs = readBlobs();
  blobs[key] = dataUrl;
  try {
    localStorage.setItem(BLOB_KEY, JSON.stringify(blobs));
  } catch (err) {
    if (isQuotaError(err)) {
      throw new StorageQuotaError(
        'Not enough browser storage for this file. Try a smaller file or delete older documents.',
      );
    }
    throw err;
  }
}

export function getBlob(key: string): string | null {
  return readBlobs()[key] ?? null;
}

export function deleteBlob(key: string): void {
  const blobs = readBlobs();
  delete blobs[key];
  localStorage.setItem(BLOB_KEY, JSON.stringify(blobs));
}

export function storageFootprint(): { db: number; blobs: number } {
  return {
    db: (localStorage.getItem(DB_KEY) || '').length,
    blobs: (localStorage.getItem(BLOB_KEY) || '').length,
  };
}

/* ---------------------------------------------------------------- session */

export function loadSession(): string {
  return localStorage.getItem(SESSION_KEY) || DEFAULT_PERSON;
}

export function saveSession(employeeId: string | null): void {
  if (employeeId) localStorage.setItem(SESSION_KEY, employeeId);
  else localStorage.removeItem(SESSION_KEY);
}

/** Read a File into a data URL for the blob store. */
export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

export function fileToText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsText(file);
  });
}
