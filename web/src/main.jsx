import React, { StrictMode, Suspense, lazy, Component } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './crypto-compat.js';
import './styles.css';

const isAdminRoute =
  window.location.pathname.replace(/\/+$/, '') === '/admin';

const AdminRoute = lazy(async () => {
  const { default: AdminGate, AuthProvider } =
    await import('./admin/AdminGate.jsx');

  function ProtectedAdmin() {
    return (
      <AuthProvider>
        <AdminGate />
      </AuthProvider>
    );
  }

  return { default: ProtectedAdmin };
});

class AdminErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <main style={{
          background: '#080e14',
          color: '#fff',
          minHeight: '100vh',
          padding: '40px',
          fontFamily: 'Arial'
        }}>
          <h2>ACOUSTIQ AI Admin Error</h2>
          <pre style={{ whiteSpace: 'pre-wrap', color: '#ff9b9b' }}>
            {this.state.error.message}
          </pre>
        </main>
      );
    }

    return this.props.children;
  }
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {isAdminRoute ? (
      <AdminErrorBoundary>
        <Suspense fallback={
          <div style={{
            background: '#080e14',
            color: '#fff',
            minHeight: '100vh',
            padding: '40px'
          }}>
            Loading ACOUSTIQ AI Admin...
          </div>
        }>
          <AdminRoute />
        </Suspense>
      </AdminErrorBoundary>
    ) : (
      <App />
    )}
  </StrictMode>
);
