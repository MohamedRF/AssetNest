import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router-dom';
import { AppLayout } from './components/layout/AppLayout';
import { Login } from './pages/Login';

// Route-level code splitting: each page ships as its own chunk so the first
// paint only downloads the shell + login, not every workspace screen.
const AcceptInvite = lazy(() => import('./pages/AcceptInvite').then((m) => ({ default: m.AcceptInvite })));
const Approvals = lazy(() => import('./pages/Approvals').then((m) => ({ default: m.Approvals })));
const AssetDetailPage = lazy(() =>
  import('./pages/AssetDetail').then((m) => ({ default: m.AssetDetailPage })),
);
const AssetQrLink = lazy(() => import('./pages/AssetDetail').then((m) => ({ default: m.AssetQrLink })));
const AuditDetailPage = lazy(() =>
  import('./pages/AuditDetail').then((m) => ({ default: m.AuditDetailPage })),
);
const Audits = lazy(() => import('./pages/Audits').then((m) => ({ default: m.Audits })));
const Automations = lazy(() => import('./pages/Automations').then((m) => ({ default: m.Automations })));
const Imports = lazy(() => import('./pages/Imports').then((m) => ({ default: m.Imports })));
const AssetForm = lazy(() => import('./pages/AssetForm').then((m) => ({ default: m.AssetForm })));
const AssetsList = lazy(() => import('./pages/AssetsList').then((m) => ({ default: m.AssetsList })));
const Custody = lazy(() => import('./pages/Custody').then((m) => ({ default: m.Custody })));
const Dashboard = lazy(() => import('./pages/Dashboard').then((m) => ({ default: m.Dashboard })));
const ForgotPassword = lazy(() =>
  import('./pages/ForgotPassword').then((m) => ({ default: m.ForgotPassword })),
);
const Integrations = lazy(() => import('./pages/Integrations').then((m) => ({ default: m.Integrations })));
const Kits = lazy(() => import('./pages/Kits').then((m) => ({ default: m.Kits })));
const KitDetail = lazy(() => import('./pages/KitDetail').then((m) => ({ default: m.KitDetail })));
const Locations = lazy(() => import('./pages/Locations').then((m) => ({ default: m.Locations })));
const Maintenance = lazy(() => import('./pages/Maintenance').then((m) => ({ default: m.Maintenance })));
const NotFound = lazy(() => import('./pages/NotFound').then((m) => ({ default: m.NotFound })));
const Reports = lazy(() => import('./pages/Reports').then((m) => ({ default: m.Reports })));
const ResetPassword = lazy(() => import('./pages/ResetPassword').then((m) => ({ default: m.ResetPassword })));
const Settings = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })));
const Warranties = lazy(() => import('./pages/Warranties').then((m) => ({ default: m.Warranties })));
const Team = lazy(() => import('./pages/Team').then((m) => ({ default: m.Team })));

function PageFallback() {
  return (
    <p
      role="status"
      className="rounded-xl border border-border bg-surface p-8 text-center text-sm text-muted-foreground"
    >
      Loading…
    </p>
  );
}

export function App() {
  return (
    <Suspense fallback={<PageFallback />}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        {/* AppLayout gates all nested routes behind the session probe. */}
        <Route element={<AppLayout />}>
          <Route index element={<Dashboard />} />
          <Route path="assets" element={<AssetsList />} />
          <Route path="assets/new" element={<AssetForm />} />
          <Route path="assets/:assetId" element={<AssetDetailPage />} />
          <Route path="assets/:assetId/edit" element={<AssetForm />} />
          <Route path="asset-qr/:workspaceId/:assetId" element={<AssetQrLink />} />
          <Route path="locations" element={<Locations />} />
          <Route path="custody" element={<Custody />} />
          <Route path="kits" element={<Kits />} />
          <Route path="kits/:kitId" element={<KitDetail />} />
          <Route path="maintenance" element={<Maintenance />} />
          <Route path="warranties" element={<Warranties />} />
          <Route path="audits" element={<Audits />} />
          <Route path="audits/:auditId" element={<AuditDetailPage />} />
          <Route path="imports" element={<Imports />} />
          <Route path="reports" element={<Reports />} />
          <Route path="approvals" element={<Approvals />} />
          <Route path="automations" element={<Automations />} />
          <Route path="integrations" element={<Integrations />} />
          <Route path="settings" element={<Settings />} />
          <Route path="team" element={<Team />} />
          <Route path="*" element={<NotFound />} />
        </Route>
        <Route path="/accept-invite" element={<AcceptInvite />} />
      </Routes>
    </Suspense>
  );
}
