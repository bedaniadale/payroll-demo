/** Pieces of the pay run that several steps share. */

import React, { useEffect, useRef, useState } from 'react';
import type { AttendanceRecord, Employee, PayslipComputation } from '../types';
import { compareSlips, signedMoney } from '../domain/review';
import { classNames, formatTime, minutesToTime, money, round2, timeToMinutes } from '../lib/utils';

/** Money that counts to its new value when it changes, so a fix is visible. */
export function LiveMoney({ value }: { value: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current;
    if (start === value) return undefined;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { from.current = value; setShown(value); return undefined; }
    const began = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - began) / 700);
      const next = start + (value - start) * (1 - (1 - t) ** 3);
      from.current = t === 1 ? value : next;
      setShown(from.current);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <>{money(shown)}</>;
}

/** One working day drawn to scale: the shift, approved overtime and time worked. */
export function DayStrip({
  employee, record, timeIn, timeOut, approvedOvertime,
}: {
  employee: Employee;
  record: AttendanceRecord;
  timeIn: string | null;
  timeOut: string | null;
  approvedOvertime: number;
}) {
  const shiftIn = timeToMinutes(record.scheduledIn ?? employee.schedule.timeIn) ?? 480;
  let shiftOut = timeToMinutes(record.scheduledOut ?? employee.schedule.timeOut) ?? 1020;
  if (shiftOut <= shiftIn) shiftOut += 1440;
  const inMin = timeToMinutes(timeIn);
  let outMin = timeToMinutes(timeOut);
  if (inMin !== null && outMin !== null && outMin <= inMin) outMin += 1440;
  const otEnd = shiftOut + approvedOvertime * 60;

  const start = Math.floor((Math.min(shiftIn, inMin ?? shiftIn) - 30) / 60) * 60;
  const end = Math.ceil((Math.max(otEnd, outMin ?? 0, shiftOut) + 45) / 60) * 60;
  const at = (m: number) => ((m - start) / (end - start)) * 100;
  const span = (a: number, b: number) => ({ left: `${at(a)}%`, width: `${Math.max(0, at(b) - at(a))}%` });
  const step = end - start > 720 ? 180 : 120;
  const hours: number[] = [];
  for (let m = Math.ceil(start / step) * step; m <= end; m += step) hours.push(m);
  const said = outMin !== null ? `left ${formatTime(timeOut)}` : 'no time-out recorded';

  return (
    <div className="day">
      <div className="day-track" role="img" aria-label={`Shift ${formatTime(minutesToTime(shiftIn))} to ${formatTime(minutesToTime(shiftOut))}. ${inMin === null ? 'No time-in' : `Clocked in ${formatTime(timeIn)}`}, ${said}.`}>
        <div className="day-shift" style={span(shiftIn, shiftOut)} />
        {approvedOvertime > 0 && <div className="day-ot" style={span(shiftOut, otEnd)} />}
        {inMin !== null && outMin !== null && <div className="day-worked" style={span(inMin, outMin)} />}
        {inMin !== null && outMin === null && <div className="day-open" style={span(inMin, Math.max(shiftOut, otEnd))} />}
        {inMin !== null && <span className={classNames('day-pin', at(inMin) < 14 && 'start')} style={{ left: `${at(inMin)}%` }}>In {formatTime(timeIn)}</span>}
        {inMin !== null && (
          <span
            className={classNames('day-pin', at(outMin ?? Math.max(shiftOut, otEnd)) > 84 && 'end', outMin === null && 'bad')}
            style={{ left: `${at(outMin ?? Math.max(shiftOut, otEnd))}%` }}
          >
            {outMin === null ? 'Out missing' : `Out ${formatTime(timeOut)}`}
          </span>
        )}
      </div>
      <div className="day-hours" aria-hidden>
        {hours.filter((m) => at(m) > 3 && at(m) < 97).map((m) => (
          <span key={m} style={{ left: `${at(m)}%` }}>{formatTime(minutesToTime(m)).replace(':00', '')}</span>
        ))}
      </div>
      <div className="day-key">
        {outMin !== null && <span>Time worked</span>}
        <span className="k-shift">Shift</span>
        {approvedOvertime > 0 && <span className="k-ot">Approved overtime, {approvedOvertime} hours</span>}
      </div>
    </div>
  );
}

/** What a change does to one person's pay, before it is saved. */
export function PayEffect({
  now, after, name, heading = 'What this does to pay',
}: {
  now: PayslipComputation;
  after: PayslipComputation;
  name: string;
  heading?: string;
}) {
  const lines = compareSlips(after, now).filter((l) => l.effect !== 0);
  const delta = round2(after.netPay - now.netPay);
  return (
    <div className="effect" aria-live="polite">
      <table>
        <caption>{heading}</caption>
        <thead><tr><th scope="col"><span className="sr-only">Line</span></th><th scope="col">Now</th><th scope="col">After</th></tr></thead>
        <tbody>
          {lines.map((l) => (
            <tr key={`${l.side}${l.code}`}><th scope="row">{l.label}</th><td className="muted">{money(l.before)}</td><td>{money(l.now)}</td></tr>
          ))}
          <tr className="net"><th scope="row">Take-home pay</th><td>{money(now.netPay)}</td><td>{money(after.netPay)}</td></tr>
        </tbody>
      </table>
      <div className={classNames('delta', delta < 0 && 'down', delta === 0 && 'same')}>
        {delta === 0
          ? <span>Pay stays the same. The day is still recorded in full.</span>
          : <><span>{delta > 0 ? `${name} gets more` : `${name} gets less`}</span><span>{signedMoney(delta)}</span></>}
      </div>
    </div>
  );
}
