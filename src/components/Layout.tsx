/** Application frame: top bar with the person switch, side navigation, toasts. */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useStore } from '../store/AppStore';
import type { Employee } from '../types';
import { Avatar, ConfirmDialog, Modal, Person, fullName } from './ui';
import { Icon, type IconName } from './icons';
import { Guide, useGuide } from './Guide';
import { inboxFor } from '../domain/workflow';
import { classNames } from '../lib/utils';

interface NavEntry { to: string; label: string; short?: string; icon: IconName; count?: number; end?: boolean }

function navFor(role: Employee['role'], waiting: number): { main: NavEntry[]; own: NavEntry[] } {
  const own: NavEntry[] = [
    { to: '/me', label: 'My pay', icon: 'payslips', end: true },
    { to: '/me/hours', label: 'My hours', icon: 'clock' },
    { to: '/me/requests', label: 'My time off', icon: 'leave' },
    { to: '/me/profile', label: 'My details', icon: 'profile' },
  ];
  if (role === 'hr') {
    return {
      main: [
        { to: '/', label: 'Pay run', icon: 'money', end: true },
        { to: '/hours', label: 'Hours', icon: 'attendance' },
        { to: '/approvals', label: 'Requests', icon: 'approvals', count: waiting },
        { to: '/employees', label: 'Employees', short: 'People', icon: 'team' },
        { to: '/runs', label: 'Past pay runs', icon: 'history' },
        { to: '/settings', label: 'Settings', icon: 'settings' },
      ],
      own,
    };
  }
  if (role === 'manager') {
    return {
      main: [
        { to: '/', label: 'Requests', icon: 'approvals', count: waiting, end: true },
        { to: '/team', label: 'Team hours', short: 'Team', icon: 'team' },
      ],
      own,
    };
  }
  return { main: [{ ...own[0], to: '/' }, ...own.slice(1)], own: [] };
}

export default function Layout() {
  const { db, currentUser, toasts, dismissToast, resetDemoData } = useStore();
  const location = useLocation();
  const navigate = useNavigate();
  const guide = useGuide();
  const [more, setMore] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => { setMore(false); window.scrollTo(0, 0); }, [location.pathname]);

  const waiting = useMemo(
    () => (currentUser ? inboxFor(db.requests, currentUser, db.employees).length : 0),
    [db.requests, db.employees, currentUser],
  );
  if (!currentUser) return null;

  const { main, own } = navFor(currentUser.role, waiting);
  const all = [...main, ...own];
  const item = (n: NavEntry) => (
    <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => classNames('nav-item', isActive && 'is-active')}>
      <Icon name={n.icon} size={18} strokeWidth={1.8} />
      {n.label}
      {n.count ? <span className="nav-count" aria-label={`${n.count} waiting`}>{n.count}</span> : null}
    </NavLink>
  );

  return (
    <div className="shell">
      <header className="topbar">
        <Link to="/" className="brand" aria-label={`${db.settings.companyName} home`}>
          <span className="brand-mark" aria-hidden>{db.settings.logoText}</span>
          <strong>{db.settings.companyName}</strong>
        </Link>
        {!guide.open && <button type="button" className="btn ghost only-wide" onClick={guide.reopen}>Show guide</button>}
        <button type="button" className="btn ghost only-wide" onClick={() => setConfirmReset(true)}>Reset demo</button>
        <PersonSwitch />
      </header>

      <aside className="sidebar">
        <nav aria-label="Main" style={{ display: 'grid', gap: 2 }}>
          {main.map(item)}
          {own.length > 0 && <div className="nav-title">For you</div>}
          {own.map(item)}
        </nav>
        <Guide guide={guide} className="side-guide" />
      </aside>

      <div className="main">
        <main className="page">
          <Guide guide={guide} className="top-guide" />
          <Outlet />
        </main>
      </div>

      <nav className="tabbar" aria-label="Main">
        {all.slice(0, 4).map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? 'is-active' : undefined)}>
            <Icon name={n.icon} size={21} strokeWidth={1.8} />
            <span>{n.short ?? n.label}</span>
          </NavLink>
        ))}
        <button type="button" onClick={() => setMore(true)}><Icon name="menu" size={21} strokeWidth={1.8} /><span>More</span></button>
      </nav>

      <Modal open={more} title="More" onClose={() => setMore(false)}>
        <div style={{ display: 'grid', gap: 2 }}>
          {all.slice(4).map(item)}
          {!guide.open && (
            <button type="button" className="btn ghost" style={{ justifyContent: 'flex-start' }} onClick={() => { guide.reopen(); setMore(false); }}>
              Show guide
            </button>
          )}
          <button type="button" className="btn ghost" style={{ justifyContent: 'flex-start' }} onClick={() => { setMore(false); setConfirmReset(true); }}>
            Reset demo
          </button>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmReset}
        title="Reset the demo?"
        message="Everything goes back to the starting data. Fixes, approvals, imports and uploaded files from this visit are removed."
        confirmLabel="Reset demo"
        onCancel={() => setConfirmReset(false)}
        onConfirm={() => { resetDemoData(); setConfirmReset(false); navigate('/'); }}
      />

      <div className="toast-stack" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.tone}`}>
            <div>{t.message}</div>
            <button type="button" onClick={() => dismissToast(t.id)} aria-label="Dismiss"><Icon name="close" size={16} /></button>
          </div>
        ))}
      </div>
    </div>
  );
}

function PersonSwitch() {
  const { db, currentUser, switchPerson } = useStore();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const me = currentUser!;

  useEffect(() => {
    if (!open) return undefined;
    const away = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); root.current?.querySelector('button')?.focus(); }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const items = [...(root.current?.querySelectorAll<HTMLElement>('.switch-item') ?? [])];
      const at = items.indexOf(document.activeElement as HTMLElement);
      e.preventDefault();
      items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key); };
  }, [open]);

  const groups: [string, Employee[]][] = [
    ['HR, runs payroll', db.employees.filter((e) => e.role === 'hr')],
    ['Managers, approve their team', db.employees.filter((e) => e.role === 'manager')],
    ['Employees, see their own pay', db.employees.filter((e) => e.role === 'employee')],
  ];

  return (
    <div className="switch" ref={root}>
      <button type="button" className="switch-btn" aria-haspopup="menu" aria-expanded={open} aria-label={`Viewing as ${fullName(me)}. Switch person`} onClick={() => setOpen((o) => !o)}>
        <Avatar employee={me} />
        <span className="who role"><strong>{fullName(me)}</strong><span>{me.position}</span></span>
        <Icon name="chevronDown" size={16} />
      </button>
      {open && (
        <div className="switch-menu" role="menu" aria-label="Switch person">
          {groups.map(([label, people]) => (
            <div key={label} role="group" aria-label={label}>
              <h3>{label}</h3>
              {people.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={e.id === me.id}
                  className="switch-item"
                  onClick={() => { switchPerson(e.id); setOpen(false); navigate('/'); }}
                >
                  <Person employee={e} />
                  {e.id === me.id && <Icon name="check" size={17} />}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
