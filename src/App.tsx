import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './store/auth';
import { Layout } from './components/Layout';
import { RequireAdmin, RequireAuth } from './components/guards';
import { Spinner } from './components/ui';
import Home from './pages/Home';
import { DEFAULT_AFTER_LOGIN } from './lib/redirect';
import { likelySignedIn } from './lib/sessionHint';
import { mock } from './lib/runtime';

// Home and the layout are what a first visit paints, so they stay in the entry chunk. Every other page is its own chunk.
const HowItWorks = lazy(() => import('./pages/HowItWorks'));
const Scan = lazy(() => import('./pages/Scan'));
const Result = lazy(() => import('./pages/Result'));
const DetectResult = lazy(() => import('./pages/DetectResult'));
const About = lazy(() => import('./pages/About'));
const Login = lazy(() => import('./pages/Auth').then((m) => ({ default: m.Login })));
const Register = lazy(() => import('./pages/Auth').then((m) => ({ default: m.Register })));
const ForgotPassword = lazy(() => import('./pages/Auth').then((m) => ({ default: m.ForgotPassword })));
const NewPassword = lazy(() => import('./pages/Auth').then((m) => ({ default: m.NewPassword })));
const Analyze = lazy(() => import('./pages/Analyze'));
const UserDashboard = lazy(() => import('./pages/Dashboard'));
const History = lazy(() => import('./pages/History'));
const HistoryDetail = lazy(() => import('./pages/HistoryDetail'));
const Chat = lazy(() => import('./pages/Chat'));
const Profile = lazy(() => import('./pages/Profile'));
const AdminLayout = lazy(() => import('./pages/admin/AdminLayout'));
const Dashboard = lazy(() => import('./pages/admin/Dashboard'));
const ModelMonitor = lazy(() => import('./pages/admin/ModelMonitor'));
const Users = lazy(() => import('./pages/admin/Users'));
const Audit = lazy(() => import('./pages/admin/Audit'));

/**
 * Landing page for guests; signed-in users go straight to their dashboard. While the session is still being read, a visitor with
 * no saved session is already known to be a guest, so the landing page is painted at once instead of behind a spinner (the spinner
 * swapped for the full page is what made the footer jump). Only someone who may be signed in waits.
 */
function HomeRoute() {
  const { user, ready } = useAuth();
  if (!ready && likelySignedIn(typeof localStorage === 'undefined' ? [] : Object.keys(localStorage), !!mock?.auth.current())) {
    return <div className="p-12 text-center"><Spinner label="Memuat..." /></div>;
  }
  return user ? <Navigate to={DEFAULT_AFTER_LOGIN} replace /> : <Home />;
}

function NotFound() {
  return <div className="py-16 text-center"><h1>404</h1><p className="mt-2">Halaman tidak ditemukan.</p></div>;
}

export default function App() {
  const init = useAuth((s) => s.init);
  useEffect(() => { init(); }, [init]);

  return (
    <BrowserRouter>
      <Suspense fallback={<div className="p-12 text-center"><Spinner label="Memuat..." /></div>}>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<HomeRoute />} />
            <Route path="how-it-works" element={<HowItWorks />} />
            <Route path="scan" element={<Scan />} />
            <Route path="analysis/:analysisId" element={<RequireAuth><Result /></RequireAuth>} />
            <Route path="detect-result" element={<DetectResult />} />
            <Route path="about" element={<About />} />
            <Route path="login" element={<Login />} />
            <Route path="register" element={<Register />} />
            <Route path="forgot-password" element={<ForgotPassword />} />
            {/* Public on purpose: the e-mailed link lands here with a recovery session, not a normal login */}
            <Route path="reset-password" element={<NewPassword />} />
            <Route path="analyze" element={<RequireAuth><Analyze /></RequireAuth>} />
            <Route path="dashboard" element={<RequireAuth><UserDashboard /></RequireAuth>} />
            <Route path="history" element={<RequireAuth><History /></RequireAuth>} />
            <Route path="history/:scanId" element={<RequireAuth><HistoryDetail /></RequireAuth>} />
            <Route path="chat" element={<RequireAuth><Chat /></RequireAuth>} />
            <Route path="profile" element={<RequireAuth><Profile /></RequireAuth>} />
            <Route path="*" element={<NotFound />} />
          </Route>
          <Route path="admin" element={<RequireAdmin><AdminLayout /></RequireAdmin>}>
            <Route index element={<Dashboard />} />
            <Route path="model" element={<ModelMonitor />} />
            <Route path="users" element={<Users />} />
            <Route path="audit" element={<Audit />} />
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
