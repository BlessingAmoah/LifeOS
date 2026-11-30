import { Outlet, Link, useLocation } from 'react-router-dom';
import Navbar from './Navbar';
import Footer from './Footer';
import './Layout.css';

const Layout = () => {
  const location = useLocation();

  const navItems = [
    { path: '', label: 'Dashboard', icon: '📊' },
    { path: 'identity', label: 'Identity', icon: '👤' },
    { path: 'employment', label: 'Employment', icon: '💼' },
    { path: 'finance', label: 'Finance', icon: '💰' },
    { path: 'christian-life', label: 'Christian Life', icon: '🙏' },
    { path: 'personal', label: 'Personal Growth', icon: '🤝' },
    { path: 'habits', label: 'Habits', icon: '✅' },
    { path: 'health', label: 'Health', icon: '💪' },
    { path: 'documents', label: 'Documents', icon: '📁' },
    { path: 'immigration', label: 'Immigration', icon: '🌍' },
  ];

  return (
    <div className="layout">
      <Navbar />
      <div className="layout-body">
        <aside className="sidebar">
          <div className="sidebar-header">
            <h1><strong>LifeOS</strong></h1>
          </div>
          <nav className="sidebar-nav" aria-label="Dashboard sections">
            {navItems.map((item) => {
              const fullPath = item.path === '' ? '/dashboard' : `/dashboard/${item.path}`;
              const isActive = location.pathname === fullPath;
              return (
                <Link
                  key={item.path || 'dashboard'}
                  to={item.path}
                  className={`nav-item ${isActive ? 'active' : ''}`}
                  aria-current={isActive ? 'page' : undefined}
                  title={item.label}
                >
                  <span className="nav-icon" aria-hidden="true">{item.icon}</span>
                  <span className="nav-label">{item.label}</span>
                </Link>
              );
            })}
          </nav>
          {/* Removed logout button from sidebar - it's in Navbar */}
        </aside>
        <main className="main-content">
          <Outlet />
        </main>
      </div>
      <Footer />
    </div>
  );
};

export default Layout;
