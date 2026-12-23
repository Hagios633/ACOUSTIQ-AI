import React, { StrictMode, Suspense, lazy, Component } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './crypto-compat.js';
import './styles.css';

const recoveryHash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
const recoveryQuery = new URLSearchParams(window.location.search);
const isRecoveryCallback = recoveryHash.get('type') === 'recovery' || recoveryQuery.get('type') === 'recovery' || recoveryQuery.has('code');
if (isRecoveryCallback) sessionStorage.setItem('acoustiq_password_recovery_pending', '1');
if (isRecoveryCallback && window.location.pathname.replace(/\/+$/, '') !== '/reset-password') {
  const callbackUrl = `/reset-password${window.location.search}${window.location.hash}`;
  window.history.replaceState(null, '', callbackUrl);
}
const route = window.location.pathname.replace(/\/+$/, '') || '/';
const isAdminRoute = route === '/admin';
const isInviteRoute = route === '/accept-invite';
const isResetRoute = route === '/reset-password';
const isWorkspaceRoute = route === '/';

const AdminRoute = lazy(async () => {
  const { default: AdminGate, AuthProvider } = await import('./admin/AdminGate.jsx');
  function ProtectedAdmin() { return <AuthProvider><AdminGate /></AuthProvider>; }
  return { default: ProtectedAdmin };
});
const InviteRoute = lazy(() => import('./admin/AcceptInvite.jsx'));
const ResetPasswordRoute = lazy(() => import('./admin/ResetPassword.jsx'));

class AdminErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    if (this.state.error) return <main style={{background:'#080e14',color:'#fff',minHeight:'100vh',padding:'40px',fontFamily:'Arial'}}>
      <h2>ACOUSTIQ AI Secure Access Error</h2>
      <pre style={{whiteSpace:'pre-wrap',color:'#ff9b9b'}}>{this.state.error.message}</pre>
    </main>;
    return this.props.children;
  }
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {isAdminRoute || isInviteRoute || isResetRoute || isWorkspaceRoute ? <AdminErrorBoundary>
      <Suspense fallback={<div style={{background:'#080e14',color:'#fff',minHeight:'100vh',padding:'40px'}}>Loading ACOUSTIQ AI secure access...</div>}>
        {isInviteRoute ? <InviteRoute /> : isResetRoute ? <ResetPasswordRoute /> : <AdminRoute />}
      </Suspense>
    </AdminErrorBoundary> : <App />}
  </StrictMode>
);
