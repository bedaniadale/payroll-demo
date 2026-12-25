/** The pay run HR is working on: check hours, review pay, approve, release. */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useStore } from '../store/AppStore';
import { EmptyState, Notice } from '../components/ui';
import { Icon } from '../components/icons';
import { LiveMoney } from '../components/PayBits';
import { currentRun, findIssues, previousRun, signedMoney } from '../domain/review';
import { hoursAreIn, payDayFor, runTotals, usualPayDay } from '../domain/payroll';
import type { PayrollRun } from '../types';
import { addDays, classNames, formatDate, formatPeriod, plural, round2, todayISO } from '../lib/utils';
import { StepHours } from './run/StepHours';
import { StepPay } from './run/StepPay';
import { StepApprove } from './run/StepApprove';
import { StepRelease } from './run/StepRelease';

export type StepKey = 'hours' | 'pay' | 'approve' | 'release';
const STEPS: StepKey[] = ['hours', 'pay', 'approve', 'release'];

export default function PayRunPage() {
  const { runId } = useParams();
  const { db } = useStore();
  const run = runId ? db.payrollRuns.find((r) => r.id === runId) : currentRun(db.payrollRuns);
  if (!run) {
    return (
      <EmptyState
        icon="money"
        title="No pay run here"
        message="It may have been deleted, or the demo was reset."
        action={<Link className="btn primary" to="/runs">See all pay runs</Link>}
      />
    );
  }
  return <PayRunView key={run.id} run={run} />;
}

function PayRunView({ run }: { run: PayrollRun }) {
  const { db } = useStore();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const issues = useMemo(() => (run.status === 'paid' ? [] : findIssues(db, run)), [db, run]);
  const before = previousRun(db.payrollRuns, run);
  const mustFix = issues.filter((i) => i.mustFix).length;
  const totals = useMemo(() => runTotals(run.payslips), [run.payslips]);
  const lastNet = useMemo(() => (before ? runTotals(before.payslips).net : null), [before]);

  const wanted = params.get('step') as StepKey | null;
  const natural: StepKey = run.status === 'paid' || run.status === 'approved' ? 'release' : issues.length ? 'hours' : 'pay';
  const [settled] = useState(natural);
  const step = wanted && STEPS.includes(wanted) ? wanted : settled;

  const go = (next: StepKey) => {
    const p = new URLSearchParams(params);
    p.set('step', next);
    p.delete('person');
    setParams(p);
    window.scrollTo(0, 0);
  };

  // Say how much the last fix moved the total.
  const lastTotal = useRef(totals.net);
  const [moved, setMoved] = useState(0);
  useEffect(() => {
    if (lastTotal.current !== totals.net) { setMoved(round2(totals.net - lastTotal.current)); lastTotal.current = totals.net; }
  }, [totals.net]);

  const approved = run.status === 'approved' || run.status === 'paid';
  const complete = approved || hoursAreIn(run);
  const usual = usualPayDay(run);
  const planned = payDayFor(run, db.holidays);
  const payNote = run.status !== 'paid' && run.payDate > planned ? `, because ${formatDate(planned, 'long')} has passed`
    : run.payDate < usual ? `, the last bank day before ${formatDate(usual, 'long')}` : '';
  const status: Record<StepKey, { title: string; note: string; done: boolean }> = {
    hours: {
      title: 'Check hours',
      note: run.status === 'paid' ? 'Checked' : mustFix ? `${mustFix} to fix` : issues.length ? `${issues.length} worth checking` : complete ? 'All clear' : 'All clear so far',
      done: approved || (complete && mustFix === 0),
    },
    pay: { title: 'Review pay', note: `${plural(totals.headcount, 'person', 'people')}`, done: approved || (complete && step === 'approve' && mustFix === 0) },
    approve: { title: 'Approve', note: approved ? `Approved ${formatDate(run.approvedAt?.slice(0, 10))}` : complete ? 'Not yet approved' : `Opens ${formatDate(addDays(run.periodEnd, 1), 'short')}`, done: approved },
    release: {
      title: 'Release payslips',
      note: run.status === 'paid' ? `Released ${formatDate(run.releasedAt?.slice(0, 10))}` : `Pay day ${formatDate(run.payDate, 'short')}`,
      done: run.status === 'paid',
    },
  };

  return (
    <>
      <header className="run-head">
        <div>
          <h1>Pay run for {formatPeriod(run.periodStart, run.periodEnd)}</h1>
          <p className="muted mt-1">
            {run.status === 'paid' && run.payDate < todayISO() ? 'Paid' : 'Pay day is'} {formatDate(run.payDate, 'long')} for {totals.headcount} people{payNote}.
            {' '}{run.status === 'paid' && <Link to="/runs">All pay runs</Link>}
          </p>
        </div>
        <div className="run-net">
          <span className="label">{complete ? 'Total take-home pay' : 'Take-home pay so far'}</span>
          <strong className="value"><LiveMoney value={totals.net} /></strong>
          <div className={classNames('moved', moved > 0 && 'pos', moved < 0 && 'neg')} aria-live="polite">
            {moved !== 0 && !approved
              ? `${signedMoney(moved)} from your last change`
              : lastNet !== null && <span className="muted" style={{ fontWeight: 400 }}>{signedMoney(round2(totals.net - lastNet))} from last run</span>}
          </div>
        </div>
      </header>

      {!complete && (
        <div className="mt-2">
          <Notice tone="warn">
            Hours are still coming in until {formatDate(run.periodEnd, 'long')}. You can check them now. Approval opens on {formatDate(addDays(run.periodEnd, 1), 'long')}.
          </Notice>
        </div>
      )}

      <ol className="steps">
        {STEPS.map((key, i) => (
          <li key={key}>
            <button
              type="button"
              className={classNames('step', step === key && 'is-now', status[key].done && 'is-done')}
              aria-current={step === key ? 'step' : undefined}
              onClick={() => go(key)}
            >
              <span className="n" aria-hidden>{status[key].done ? <Icon name="check" size={15} strokeWidth={2.8} /> : i + 1}</span>
              <span><strong>{status[key].title}</strong><small>{status[key].note}</small></span>
            </button>
          </li>
        ))}
      </ol>

      {step === 'hours' && <StepHours run={run} issues={issues} onNext={() => go('pay')} />}
      {step === 'pay' && <StepPay run={run} before={before} onNext={() => go(approved ? 'release' : 'approve')} />}
      {step === 'approve' && <StepApprove run={run} before={before} issues={issues} go={go} />}
      {step === 'release' && <StepRelease run={run} go={go} onRunOpened={(id) => navigate(`/runs/${id}`)} />}
    </>
  );
}
