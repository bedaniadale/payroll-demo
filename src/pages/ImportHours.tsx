/**
 * Attendance import: read a raw biometric / RFID export, preview how it maps
 * onto employees, then commit it and re-evaluate the affected days.
 */

import React, { useMemo, useRef, useState } from 'react';
import { useStore } from '../store/AppStore';
import { DataTable, EmptyState, Field, Figures, Notice, PageHead, Person, fullName, type Column } from '../components/ui';
import { Link } from 'react-router-dom';
import {
  buildCredentialIndex,
  matchEmployee,
  parseAttendanceFile,
  sortPunches,
  type ParsedPunch,
  type ParseResult,
} from '../domain/attendance';
import { sampleImportCSV } from '../lib/seed';
import { fileToText } from '../store/persistence';
import type { ImportBatch } from '../types';
import { UTF8_MARKER, bytes, downloadBlob, formatDate, formatDay, formatTime, plural, todayISO } from '../lib/utils';
import { Icon } from '../components/icons';

const DEVICES = ['ZK-LOBBY-01', 'ZK-GATE-02', 'RFID-WAREHOUSE', 'HIK-ENTRANCE', 'Manual upload'];
const MAX_FILE_BYTES = 4 * 1024 * 1024;

interface Staged {
  fileName: string;
  sizeBytes: number;
  result: ParseResult;
}

export default function ImportHours() {
  const { db, importPunches, employeeById } = useStore();
  const fileInput = useRef<HTMLInputElement>(null);

  const [staged, setStaged] = useState<Staged | null>(null);
  const [deviceId, setDeviceId] = useState(DEVICES[0]);
  const [dragOver, setDragOver] = useState(false);
  const [readError, setReadError] = useState('');
  const [receipt, setReceipt] = useState<ImportBatch | null>(null);
  const [busy, setBusy] = useState(false);

  const credentialIndex = useMemo(() => buildCredentialIndex(db.employees), [db.employees]);

  const preview = useMemo(() => {
    if (!staged) return null;
    const { punches } = staged.result;
    const sorted = sortPunches(db, credentialIndex, punches, todayISO());
    return {
      ...sorted,
      punches,
      unmatched: [...sorted.unmatched.entries()].sort((a, b) => b[1] - a[1]),
      unmatchedCount: [...sorted.unmatched.values()].reduce((a, b) => a + b, 0),
      dates: [...new Set(punches.map((p) => p.date))].sort(),
    };
  }, [staged, db, credentialIndex]);

  const readFile = async (file: File) => {
    setReadError('');
    setReceipt(null);
    // Lets the same file be chosen again after it is corrected.
    if (fileInput.current) fileInput.current.value = '';
    if (file.size === 0) {
      setStaged(null);
      setReadError(`${file.name} is empty. Export the log from the terminal again, then choose the new file.`);
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setStaged(null);
      setReadError(`${file.name} is ${bytes(file.size)}. Files can be up to ${bytes(MAX_FILE_BYTES)}.`);
      return;
    }
    try {
      const text = await fileToText(file);
      if (text.includes('\u0000') || text.includes('\uFFFD')) {
        setStaged(null);
        setReadError(`${file.name} is not a text file. Export the log as CSV, TSV, TXT or DAT. An Excel workbook has to be saved as CSV first.`);
        return;
      }
      const result = parseAttendanceFile(text);
      if (result.punches.length === 0) {
        setStaged(null);
        setReadError(`No clock-ins found in ${file.name}. Each row needs an employee ID, a date and a time.`);
        return;
      }
      setStaged({ fileName: file.name, sizeBytes: file.size, result });
      if (/rfid|card/i.test(file.name)) setDeviceId('RFID-WAREHOUSE');
    } catch (err) {
      setStaged(null);
      setReadError(err instanceof Error ? err.message : 'The file could not be read.');
    }
  };

  const commit = () => {
    if (!staged || !preview) return;
    setBusy(true);
    try {
      const outcome = importPunches({
        parsed: staged.result.punches,
        fileName: staged.fileName,
        deviceId,
        format: staged.result.format,
        rowsRead: staged.result.rowsRead,
        errors: staged.result.errors,
      });
      setReceipt(outcome.batch);
      setStaged(null);
      if (fileInput.current) fileInput.current.value = '';
    } finally {
      setBusy(false);
    }
  };

  const sampleName = `lobby-terminal-${todayISO()}.csv`;
  const downloadSample = () => downloadBlob(UTF8_MARKER + sampleImportCSV(db.employees, todayISO()), sampleName, 'text/csv;charset=utf-8');
  const trySample = () => void readFile(new File([sampleImportCSV(db.employees, todayISO())], sampleName, { type: 'text/csv' }));

  const previewColumns: Column<ParsedPunch>[] = [
    {
      key: 'employee', header: 'Employee',
      render: (p) => { const e = matchEmployee(credentialIndex, p.credential); return e ? <Person employee={e} size="sm" /> : <span className="badge danger wrap">Unknown ID {p.credential}</span>; },
    },
    { key: 'date', header: 'Date', wide: true, render: (p) => formatDay(p.date) },
    { key: 'time', header: 'Time', align: 'right', render: (p) => formatTime(p.time) },
    { key: 'direction', header: 'Punch', render: (p) => (p.direction === 'in' ? 'In' : p.direction === 'out' ? 'Out' : 'Worked out from the shift') },
  ];

  const batchColumns: Column<ImportBatch>[] = [
    { key: 'file', header: 'File', sortValue: (b) => b.fileName, render: (b) => <><strong>{b.fileName}</strong><div className="small muted">{b.deviceId}</div></> },
    {
      key: 'when', header: 'Imported', wide: true, sortValue: (b) => b.importedAt,
      render: (b) => { const by = employeeById(b.importedBy); return <>{formatDate(b.importedAt.slice(0, 10))}<div className="small muted">{by ? fullName(by) : 'System'}</div></>; },
    },
    { key: 'accepted', header: 'Punches added', align: 'right', render: (b) => b.punchesAccepted.toLocaleString() },
    { key: 'dupes', header: 'Already had', align: 'right', wide: true, render: (b) => b.duplicates },
    { key: 'unmatched', header: 'Unknown IDs', align: 'right', wide: true, render: (b) => (b.unmatched ? <strong className="neg">{b.unmatched}</strong> : 0) },
  ];

  const discard = () => { setStaged(null); if (fileInput.current) fileInput.current.value = ''; };

  return (
    <>
      <p className="mb-2"><Link to="/hours">Hours</Link></p>
      <PageHead title="Import device file">
        Load the export from a fingerprint terminal or card gate. You see every match before anything is saved.
      </PageHead>
      <div className="grid grid-side" style={{ gap: 28 }}>
        <div className="stack">
          {receipt && (
            <div className="done">
              <Icon name="success" size={32} />
              <div>
                <h2>{plural(receipt.punchesAccepted, 'punch', 'punches')} added</h2>
                <p>{receipt.fileName}: {plural(receipt.daysGenerated, 'daily record')} worked out, {receipt.duplicates} already on file, {receipt.unmatched} from unknown IDs.</p>
              </div>
              <Link className="btn primary" to="/hours">See the hours</Link>
            </div>
          )}

          {!staged && (
            <section>
              <input
                ref={fileInput}
                type="file"
                aria-label="Device file"
                className="sr-only"
                tabIndex={-1}
                accept=".csv,.txt,.tsv,.dat,.log,text/plain,text/csv"
                onChange={(e) => { const file = e.target.files?.[0]; if (file) void readFile(file); }}
              />
              <button
                type="button"
                className={`dropzone ${dragOver ? 'is-over' : ''}`}
                onClick={() => fileInput.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => { e.preventDefault(); setDragOver(false); const file = e.dataTransfer.files?.[0]; if (file) void readFile(file); }}
              >
                <Icon name="import" size={26} strokeWidth={1.6} />
                <strong>Drop a file here or choose one</strong>
                <span className="muted small">CSV, TSV, TXT or DAT up to {bytes(MAX_FILE_BYTES)}</span>
              </button>
              <div className="fix-actions">
                <button type="button" className="btn primary" onClick={trySample}>Try with a sample file</button>
                <button type="button" className="btn ghost" onClick={downloadSample}>Download the sample</button>
              </div>
              {readError && <div className="mt-2"><Notice tone="danger">{readError}</Notice></div>}
            </section>
          )}

          {staged && preview && (
            <section className="card">
              <header className="card-header">
                <div className="card-title"><h2>{staged.fileName}</h2><p>{staged.result.format}</p></div>
                <Field label="Came from">
                  <select value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>{DEVICES.map((d) => <option key={d}>{d}</option>)}</select>
                </Field>
              </header>
              <div className="card-body col">
                <Figures items={[
                  { label: 'Ready to add', value: preview.ready.length, strong: true },
                  { label: 'Already on file', value: preview.duplicates },
                  { label: 'Unknown IDs', value: preview.unmatchedCount },
                  { label: 'Dates', value: preview.dates.length === 1 ? formatDay(preview.dates[0]) : preview.dates.length ? `${formatDay(preview.dates[0])} to ${formatDay(preview.dates[preview.dates.length - 1])}` : 'None' },
                ]} />
                {staged.result.errors.length > 0 && <Notice tone="warn">{plural(staged.result.errors.length, 'row')} could not be read and will be skipped. First: {staged.result.errors[0]}</Notice>}
                {preview.unmatched.length > 0 && (
                  <Notice tone="warn">
                    These IDs belong to nobody on file, so their punches are left out: {preview.unmatched.slice(0, 8).map(([c, n]) => `${c} (${n})`).join(', ')}.
                    Set the fingerprint ID or card number on the employee’s record, then import again.
                  </Notice>
                )}
                {preview.locked > 0 && <Notice tone="warn">{plural(preview.locked, 'punch is', 'punches are')} for days already paid, so they are left out. Add any difference to the next pay run.</Notice>}
                {preview.future > 0 && <Notice tone="warn">{plural(preview.future, 'punch is', 'punches are')} dated after today and left out. Check the clock on the terminal.</Notice>}
                {preview.ready.length === 0 && <Notice tone="muted">There is nothing new in this file.</Notice>}
                <div className="fix-actions" style={{ marginTop: 0 }}>
                  <button type="button" className="btn primary" disabled={busy || preview.ready.length === 0} onClick={commit}>Import {plural(preview.ready.length, 'punch', 'punches')}</button>
                  <button type="button" className="btn" onClick={discard}>Cancel</button>
                </div>
              </div>
              <DataTable
                columns={previewColumns}
                rows={preview.punches.slice(0, 50)}
                rowKey={(p, i) => `${p.credential}-${p.date}-${p.time}-${i}`}
                empty={<EmptyState icon="document" title="No punches found" message="Check that the file has an ID column and a date and time." />}
              />
              {preview.punches.length > 50 && <div className="card-footer small muted">Showing the first 50 of {preview.punches.length}.</div>}
            </section>
          )}

          <section className="card">
            <header className="card-header"><h2>Earlier imports</h2></header>
            <DataTable columns={batchColumns} rows={db.batches} rowKey={(b) => b.id} initialSort={{ key: 'when', direction: 'desc' }} empty={<EmptyState icon="documents" title="No imports yet" message="Import your first device file above." />} />
          </section>
        </div>

        <aside className="stack">
          <section>
            <h2 className="mb-2">Files that work</h2>
            <div className="col" style={{ gap: 12 }}>
              <div><strong>ZKTeco and Anviz</strong><p className="small muted">AC-No, Name, Date/Time, State, Verify Mode</p></div>
              <div><strong>Card gates</strong><p className="small muted">CardNo, Timestamp, Direction</p></div>
              <div><strong>Any CSV or TSV</strong><p className="small muted">An ID column plus a date and time, with or without a header row</p></div>
            </div>
          </section>
          <section>
            <h2 className="mb-2">Good to know</h2>
            <div className="col small muted" style={{ gap: 10 }}>
              <p>Importing the same file twice is safe. Punches already on file are skipped.</p>
              <p>Hours you corrected by hand are kept.</p>
              <p>Pay in the open run updates by itself.</p>
            </div>
          </section>
        </aside>
      </div>
    </>
  );
}
