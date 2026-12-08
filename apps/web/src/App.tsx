import { BrowserRouter, HashRouter, Link, Navigate, Route, Routes } from 'react-router-dom';
import { Shell } from './components/Shell';
import { Page } from './components/ui';
import { IS_DESKTOP } from './lib/api';
import { RequireAuth, isStaff, useMe } from './lib/session';
import { AcceptInvite } from './pages/AcceptInvite';
import { Account } from './pages/Account';
import { Attendance } from './pages/Attendance';
import { CheckIn } from './pages/CheckIn';
import { Classes } from './pages/Classes';
import { Dashboard } from './pages/Dashboard';
import { Family } from './pages/Family';
import { ExamDetail } from './pages/ExamDetail';
import { ExamResults } from './pages/ExamResults';
import { Exams } from './pages/Exams';
import { MarksSheet } from './pages/MarksSheet';
import { ReportCard } from './pages/ReportCard';
import { ForgotPassword } from './pages/ForgotPassword';
import { Login } from './pages/Login';
import { ResetPassword } from './pages/ResetPassword';
import { Roles } from './pages/Roles';
import { Messages } from './pages/Messages';
import { Settings } from './pages/Settings';
import { Staff } from './pages/Staff';
import { StaffAttendance } from './pages/StaffAttendance';
import { Students } from './pages/Students';
import { StudentImport } from './pages/StudentImport';
import { Fees } from './pages/Fees';
import { FeeDayBook, FeeOverdue } from './pages/FeeReports';
import { FeeSetup } from './pages/FeeSetup';
import { Leave } from './pages/Leave';
import { Zones } from './pages/Zones';

// The Windows app serves files from disk, where only index.html exists, so it uses
// #/ URLs. The browser build uses normal paths.
const Router = IS_DESKTOP ? HashRouter : BrowserRouter;

/** Staff land on the dashboard; a parent lands on their children. */
function Home() {
  const { data: me } = useMe();
  if (me && !isStaff(me)) return <Navigate to="/children" replace />;
  return <Dashboard />;
}

export function App() {
  return (
    <Router>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/accept-invite" element={<AcceptInvite />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route
          element={
            <RequireAuth>
              <Shell />
            </RequireAuth>
          }
        >
          <Route index element={<Home />} />
          <Route path="children" element={<Family />} />
          <Route path="students" element={<Students />} />
          <Route path="students/import" element={<StudentImport />} />
          <Route path="leave" element={<Leave />} />
          <Route path="fees" element={<Fees />} />
          <Route path="fees/day-book" element={<FeeDayBook />} />
          <Route path="fees/overdue" element={<FeeOverdue />} />
          <Route path="fees/setup" element={<FeeSetup />} />
          <Route path="attendance" element={<Attendance />} />
          <Route path="classes" element={<Classes />} />
          <Route path="check-in" element={<CheckIn />} />
          <Route path="staff-attendance" element={<StaffAttendance />} />
          <Route path="staff" element={<Staff />} />
          <Route path="zones" element={<Zones />} />
          <Route path="roles" element={<Roles />} />
          <Route path="settings" element={<Settings />} />
          <Route path="messages" element={<Messages />} />
          <Route path="account" element={<Account />} />
          <Route path="exams" element={<Exams />} />
          <Route path="exams/:id" element={<ExamDetail />} />
          <Route path="exams/:id/marks" element={<MarksSheet />} />
          <Route path="exams/:id/results" element={<ExamResults />} />
          <Route path="report-card/:studentId" element={<ReportCard />} />
          <Route
            path="*"
            element={
              <Page title="Page not found">
                <p>
                  That page doesn't exist. <Link to="/">Go to the dashboard</Link>.
                </p>
              </Page>
            }
          />
        </Route>
      </Routes>
    </Router>
  );
}
