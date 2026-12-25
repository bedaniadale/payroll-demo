/** "Try this first": three steps through the best flow, ticked off as they happen. */

import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStore } from '../store/AppStore';
import { GUIDE_KEY } from '../store/persistence';
import { closedPeriods } from '../domain/payroll';
import { Icon } from './icons';
import { classNames } from '../lib/utils';

const HERO = 'emp_009';

export function useGuide() {
  const { db, currentUser } = useStore();
  const [state, setState] = useState<string>(() => localStorage.getItem(GUIDE_KEY) ?? '');
  const save = (value: string) => { localStorage.setItem(GUIDE_KEY, value); setState(value); };

  const end = db.seededOn ? closedPeriods(db.seededOn, 1, 'semi_monthly', db.holidays)[0].periodEnd : '';
  const run = db.payrollRuns.find((r) => r.periodEnd === end);
  const fixed = !!run && (run.status === 'paid' || !!run.fixes?.some((f) => f.employeeId === HERO && f.key.startsWith('hours:')));
  const released = run?.status === 'paid';
  const seen = state.includes('seen');

  useEffect(() => {
    if (released && currentUser?.id === HERO && !seen) save(`${state} seen`);
  }, [released, currentUser?.id, seen, state]);
  // Reset demo clears the saved state, so pick that up when the data is rebuilt.
  useEffect(() => { setState(localStorage.getItem(GUIDE_KEY) ?? ''); }, [run?.id]);

  return {
    open: !state.includes('closed'),
    close: () => save(`${state} closed`),
    reopen: () => save(state.replace('closed', '')),
    done: [fixed, released, released && seen],
    run,
  };
}

export function Guide({ guide, className }: { guide: ReturnType<typeof useGuide>; className?: string }) {
  const navigate = useNavigate();
  const { db, currentUser, switchPerson } = useStore();
  const hr = db.employees.find((e) => e.role === 'hr');
  if (!guide.open || !guide.run) return null;

  const asHr = (to: string) => () => {
    if (currentUser?.role !== 'hr' && hr) switchPerson(hr.id);
    navigate(to);
  };
  const steps = [
    { text: "Fix Miguel's missing time-out and watch the pay change", action: 'Open it', go: asHr('/?step=hours&person=emp_009') },
    { text: 'Approve the pay run and release payslips', action: 'Go to approval', go: asHr('/?step=approve') },
    { text: 'Open the new payslip as Miguel', action: 'Switch to Miguel', go: () => { switchPerson(HERO); navigate('/'); } },
  ];
  const now = guide.done.findIndex((d) => !d);

  return (
    <section className={classNames('guide', className)} aria-label="Try this first">
      <header>
        <h2>{now === -1 ? 'That is the full pay run' : 'Try this first'}</h2>
        <button type="button" className="btn ghost icon" onClick={guide.close} aria-label="Close guide"><Icon name="close" size={16} /></button>
      </header>
      <ol>
        {steps.map((s, i) => (
          <li key={s.action} className={classNames(guide.done[i] && 'is-done', i === now && 'is-now')}>
            <span className="mark">{guide.done[i] ? <Icon name="check" size={12} strokeWidth={3} /> : i + 1}</span>
            <span>{s.text}</span>
            {i === now && <button type="button" className="btn" onClick={s.go}>{s.action}</button>}
          </li>
        ))}
        {now === -1 && <li className="is-now"><span /><span>Look around as anyone else, or reset the demo to start over.</span></li>}
      </ol>
    </section>
  );
}
