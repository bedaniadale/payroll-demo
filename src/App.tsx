import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import Layout from './components/Layout';
import { useStore } from './store/AppStore';
import type { Role } from './types';

import PayRunPage from './pages/PayRun';
import Runs from './pages/Runs';
import Hours from './pages/Hours';
import ImportHours from './pages/ImportHours';
import Approvals from './pages/Approvals';
import TeamHours from './pages/TeamHours';
import Employees from './pages/Employees';
import EmployeeDetail from './pages/EmployeeDetail';
import Settings from './pages/Settings';
import MyPay from './pages/MyPay';
import MyHours from './pages/MyHours';
import MyRequests from './pages/MyRequests';
import MyProfile from './pages/MyProfile';

/** Pages a person's role does not cover send them to their own first page. */
function Only({ roles, children }: { roles: Role[]; children: React.ReactNode }) {
  const { currentUser } = useStore();
  return currentUser && roles.includes(currentUser.role) ? <>{children}</> : <Navigate to="/" replace />;
}

function Home() {
  const { currentUser } = useStore();
  if (currentUser?.role === 'hr') return <PayRunPage />;
  if (currentUser?.role === 'manager') return <Approvals />;
  return <MyPay />;
}

export default function App() {
  const { currentUser } = useStore();
  const hr = (page: React.ReactNode) => <Only roles={['hr']}>{page}</Only>;
  // Pages start fresh when the visitor switches person.
  return (
    <Routes key={currentUser?.id}>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="runs" element={hr(<Runs />)} />
        <Route path="runs/:runId" element={hr(<PayRunPage />)} />
        <Route path="hours" element={hr(<Hours />)} />
        <Route path="hours/import" element={hr(<ImportHours />)} />
        <Route path="employees" element={hr(<Employees />)} />
        <Route path="employees/:employeeId" element={hr(<EmployeeDetail />)} />
        <Route path="settings" element={hr(<Settings />)} />
        <Route path="approvals" element={<Only roles={['hr', 'manager']}><Approvals /></Only>} />
        <Route path="team" element={<Only roles={['manager']}><TeamHours /></Only>} />
        <Route path="me" element={<MyPay />} />
        <Route path="me/hours" element={<MyHours />} />
        <Route path="me/requests" element={<MyRequests />} />
        <Route path="me/profile" element={<MyProfile />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
