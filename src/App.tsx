import React, { useCallback, useEffect, useState } from 'react';
import { StoreFront } from './components/StoreFront';
import { AdminDashboard } from './components/AdminDashboard';

function isAdminPath(pathname: string): boolean {
  return pathname === '/admin' || pathname.startsWith('/admin/');
}

export default function App() {
  const [pathname, setPathname] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );

  useEffect(() => {
    const onPopState = () => {
      setPathname(window.location.pathname);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const adminMode = isAdminPath(pathname);

  useEffect(() => {
    if (adminMode) {
      document.title = 'Nox Studio Control';
      document.documentElement.classList.add('dark');
      document.body.style.backgroundColor = '#090B12';
      document.body.style.color = '#F5F6FC';
    } else {
      document.title = 'Nox Studio Store';
      document.documentElement.classList.remove('dark');
      document.body.style.backgroundColor = '#FFFFFF';
      document.body.style.color = '#0F172A';
    }
  }, [adminMode]);

  const navigate = useCallback((targetPath: string) => {
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
      setPathname(targetPath);
      window.scrollTo({ top: 0 });
    }
  }, []);

  if (adminMode) {
    return <AdminDashboard onNavigateStore={() => navigate('/')} />;
  }

  return (
    <StoreFront
      pathname={pathname}
      onNavigate={navigate}
      onNavigateAdmin={() => navigate('/admin')}
    />
  );
}
