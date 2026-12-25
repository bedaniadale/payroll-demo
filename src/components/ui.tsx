/** Presentational primitives shared by every screen. */

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Employee } from '../types';
import { PHOTOS } from '../lib/photos';
import { classNames, initials } from '../lib/utils';
import { Icon, resolveIcon } from './icons';

export type Tone = 'ok' | 'warn' | 'danger' | 'info' | 'brand' | 'muted';

/* ---------------------------------------------------------------- surfaces */

export function PageHead({ title, children, actions }: { title: React.ReactNode; children?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        {children && <p className="muted">{children}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function Card({
  title, subtitle, actions, children, footer, padding = 'normal', className,
}: {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  padding?: 'normal' | 'tight' | 'flush';
  className?: string;
}) {
  return (
    <section className={classNames('card', className)}>
      {(title || actions) && (
        <header className="card-header">
          <div className="card-title">
            {title && <h2>{title}</h2>}
            {subtitle && <p>{subtitle}</p>}
          </div>
          {actions && <div className="card-header-actions">{actions}</div>}
        </header>
      )}
      <div className={classNames('card-body', padding !== 'normal' && padding)}>{children}</div>
      {footer && <footer className="card-footer">{footer}</footer>}
    </section>
  );
}

export function Badge({ tone = 'muted', children }: { tone?: Tone; children: React.ReactNode }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

/** Figures that belong together, read as one line rather than as separate tiles. */
export function Figures({ items }: { items: { label: string; value: React.ReactNode; note?: React.ReactNode; strong?: boolean }[] }) {
  return (
    <dl className="figures">
      {items.map((f) => (
        <div key={f.label} className={f.strong ? 'is-strong' : undefined}>
          <dt>{f.label}</dt>
          <dd>{f.value}</dd>
          {f.note && <dd className="note">{f.note}</dd>}
        </div>
      ))}
    </dl>
  );
}

export function Notice({
  tone = 'info', icon, children,
}: {
  tone?: 'info' | 'warn' | 'danger' | 'ok' | 'muted';
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  const fallback = { info: 'info', warn: 'warning', danger: 'error', ok: 'success', muted: 'info' } as const;
  return (
    <div className={`notice ${tone}`} role={tone === 'danger' ? 'alert' : undefined}>
      <span className="notice-icon" aria-hidden>{resolveIcon(icon ?? fallback[tone], 17)}</span>
      <div>{children}</div>
    </div>
  );
}

export function EmptyState({
  icon = 'inbox', title, message, action,
}: {
  icon?: React.ReactNode;
  title: string;
  message?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon" aria-hidden>{resolveIcon(icon, 26, 1.5)}</div>
      <h3>{title}</h3>
      {message && <p>{message}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Meter({ value, max, tone, label }: { value: number; max: number; tone?: 'ok' | 'warn' | 'danger'; label: string }) {
  const pct = max <= 0 ? 0 : Math.min(100, Math.max(0, (value / max) * 100));
  return (
    <div className={classNames('meter', tone)} role="meter" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={max}>
      <div style={{ width: `${pct}%` }} />
    </div>
  );
}

/* ------------------------------------------------------------------ people */

export function Avatar({ employee, size = 'md' }: { employee: Employee; size?: 'sm' | 'md' | 'lg' | 'xl' }) {
  const photo = PHOTOS[employee.id];
  return photo
    ? <img className={classNames('avatar', size)} src={photo} alt="" />
    : <span className={classNames('avatar', size)} aria-hidden>{initials(employee.firstName, employee.lastName)}</span>;
}

export const fullName = (e: Employee) => `${e.firstName} ${e.lastName}`;

export function Person({ employee, secondary, size = 'md' }: { employee: Employee; secondary?: React.ReactNode; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <span className="person">
      <Avatar employee={employee} size={size} />
      <span className="person-meta">
        <strong>{fullName(employee)}</strong>
        <span>{secondary ?? employee.position}</span>
      </span>
    </span>
  );
}

/* ------------------------------------------------------------------ inputs */

export function Field({
  label, hint, error, children, className,
}: {
  label?: React.ReactNode;
  hint?: React.ReactNode;
  error?: string;
  children: React.ReactNode;
  className?: string;
}) {
  const box = useRef<HTMLLabelElement>(null);
  // Keep a new message in view while typing, so it is not hidden under a dialog's buttons.
  useEffect(() => {
    if (error && box.current?.contains(document.activeElement)) box.current.scrollIntoView({ block: 'nearest' });
  }, [error]);
  return (
    <label ref={box} className={classNames('field', className)}>
      {label && <span className="field-label">{label}</span>}
      {children}
      {error ? <span className="error-text" role="alert">{error}</span> : hint ? <span className="hint">{hint}</span> : null}
    </label>
  );
}

/** Says how many fields need attention and moves to the first one after a failed save. */
export function FormProblems({ count, attempt }: { count: number; attempt: number }) {
  const spot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (attempt) spot.current?.closest('.modal')?.querySelector<HTMLElement>('.field:has(.error-text) :is(input, select, textarea)')?.focus();
  }, [attempt]);
  return (
    <div ref={spot} hidden={count === 0}>
      <Notice tone="danger" icon="error">{count === 1 ? 'One field needs a change.' : `${count} fields need a change.`} See the notes beside them.</Notice>
    </div>
  );
}

export function Search({ label, placeholder, value, onChange }: { label: string; placeholder: string; value: string; onChange: (v: string) => void }) {
  return (
    <Field label={label} className="grow">
      <span className="input-icon">
        <span className="icon" aria-hidden><Icon name="search" size={16} /></span>
        <input type="search" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
      </span>
    </Field>
  );
}

export function Tabs<T extends string>({
  tabs, value, onChange,
}: {
  tabs: { value: T; label: string; count?: number }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const move = (e: React.KeyboardEvent, i: number) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + tabs.length) % tabs.length;
    onChange(tabs[next].value);
    (e.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
  };
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t, i) => (
        <button
          key={t.value}
          type="button"
          role="tab"
          aria-selected={t.value === value}
          tabIndex={t.value === value ? 0 : -1}
          className={classNames('tab', t.value === value && 'is-active')}
          onClick={() => onChange(t.value)}
          onKeyDown={(e) => move(e, i)}
        >
          {t.label}
          {t.count !== undefined && <span className="count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------- modal */

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex="0"]';

export function Modal({
  open, title, subtitle, onClose, children, footer, size = 'md',
}: {
  open: boolean;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg';
}) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const titleId = useId();

  useEffect(() => {
    if (!open) return undefined;
    const opener = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current();
      if (e.key !== 'Tab' || !box.current) return;
      const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      const first = items[0];
      const last = items[items.length - 1];
      if (!first) return;
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    if (!box.current?.contains(document.activeElement)) box.current?.focus();
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
      opener?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} tabIndex={-1} className={classNames('modal', size)} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="modal-header">
          <div>
            <h2 id={titleId}>{title}</h2>
            {subtitle && <p className="muted">{subtitle}</p>}
          </div>
          <button type="button" className="btn ghost icon" onClick={onClose} aria-label="Close"><Icon name="close" size={18} /></button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-footer">{footer}</footer>}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open, title, message, confirmLabel = 'Confirm', tone = 'primary', onConfirm, onCancel,
}: {
  open: boolean;
  title: string;
  message: React.ReactNode;
  confirmLabel?: string;
  tone?: 'primary' | 'danger';
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      size="sm"
      footer={
        <>
          <button type="button" className="btn" onClick={onCancel}>Cancel</button>
          <button type="button" className={`btn ${tone}`} onClick={onConfirm}>{confirmLabel}</button>
        </>
      }
    >
      <p>{message}</p>
    </Modal>
  );
}

/* ------------------------------------------------------------- data table */

export interface Column<T> {
  key: string;
  header: React.ReactNode;
  render: (row: T, index: number) => React.ReactNode;
  align?: 'left' | 'right' | 'center';
  width?: string;
  sortValue?: (row: T) => string | number;
  /** Dropped on small screens so the table fits. */
  /** Hidden on phones; 'desktop' also hides it on tablets. */
  wide?: boolean | 'desktop';
}

export function DataTable<T>({
  columns, rows, rowKey, onRowClick, rowLabel, empty, footer, initialSort,
}: {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T, index: number) => string;
  onRowClick?: (row: T) => void;
  rowLabel?: (row: T) => string;
  empty?: React.ReactNode;
  footer?: React.ReactNode;
  initialSort?: { key: string; direction: 'asc' | 'desc' };
}) {
  const [sort, setSort] = useState(initialSort);

  const sorted = useMemo(() => {
    const col = sort && columns.find((c) => c.key === sort.key);
    if (!col?.sortValue) return rows;
    const dir = sort!.direction === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const av = col.sortValue!(a);
      const bv = col.sortValue!(b);
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
      return String(av).localeCompare(String(bv)) * dir;
    });
  }, [rows, sort, columns]);

  const toggleSort = (key: string) =>
    setSort((s) => (s?.key === key ? { key, direction: s.direction === 'asc' ? 'desc' : 'asc' } : { key, direction: 'asc' }));

  if (rows.length === 0 && empty) return <>{empty}</>;

  return (
    <div className="table-wrap">
      <table className="data">
        <thead>
          <tr>
            {columns.map((c) => {
              const active = sort?.key === c.key;
              return (
                <th
                  key={c.key}
                  className={classNames(c.align === 'right' && 'num', c.wide && 'wide', c.wide === 'desktop' && 'desktop')}
                  style={{ width: c.width }}
                  aria-sort={active ? (sort!.direction === 'asc' ? 'ascending' : 'descending') : undefined}
                >
                  {c.sortValue ? (
                    <button type="button" className="th-sort" onClick={() => toggleSort(c.key)}>
                      {c.header}
                      {active && <Icon name={sort!.direction === 'asc' ? 'sortAsc' : 'sortDesc'} size={13} strokeWidth={2.4} />}
                    </button>
                  ) : c.header || <span className="sr-only">Actions</span>}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row, i) => (
            <tr
              key={rowKey(row, i)}
              className={onRowClick ? 'is-clickable' : undefined}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              tabIndex={onRowClick ? 0 : undefined}
              aria-label={onRowClick && rowLabel ? rowLabel(row) : undefined}
              onKeyDown={onRowClick ? (e) => {
                if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onRowClick(row); }
              } : undefined}
            >
              {columns.map((c) => (
                <td key={c.key} className={classNames(c.align === 'right' && 'num', c.wide && 'wide', c.wide === 'desktop' && 'desktop')}>{c.render(row, i)}</td>
              ))}
            </tr>
          ))}
        </tbody>
        {footer && <tfoot>{footer}</tfoot>}
      </table>
    </div>
  );
}

/* ------------------------------------------------------------------ misc */

export function KeyValue({ items }: { items: [React.ReactNode, React.ReactNode][] }) {
  return (
    <dl className="kv">
      {items.map(([k, v], i) => (
        <React.Fragment key={i}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}
