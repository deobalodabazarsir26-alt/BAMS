import React, { useState, useEffect } from 'react';
import { User } from '../types';

interface SidebarProps {
  user: User;
  onNavigate: (page: string) => void;
  currentPage: string;
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  onLogout: () => void;
  duplicateGroupCount?: number;
}

const Sidebar: React.FC<SidebarProps> = ({
  user,
  onNavigate,
  currentPage,
  isOpen,
  setIsOpen,
  onLogout,
  duplicateGroupCount = 0
}) => {
  const [openMenus, setOpenMenus] = useState<Record<string, boolean>>({
    entry: true,
    verification: false,
    reports: false
  });

  useEffect(() => {
    const group = currentPage.split('-')[0];
    if (group === 'entry' || group === 'verification' || group === 'reports') {
      setOpenMenus(prev => (prev[group] ? prev : { ...prev, [group]: true }));
    }
  }, [currentPage]);

  const toggleMenu = (menuId: string) => {
    setOpenMenus(prev => ({ ...prev, [menuId]: !prev[menuId] }));
  };

  const menuSections = [
    { id: 'dashboard', label: 'Dashboard', icon: 'bi-grid-1x2-fill', type: 'single' },
    {
      id: 'entry', label: 'Account Entry', icon: 'bi-pencil-square', type: 'dropdown',
      items: [
        { id: 'entry-blo', label: 'BLO Accounts' },
        { id: 'entry-avihit', label: 'Avihit Accounts' },
        { id: 'entry-supervisor', label: 'Supervisor Accounts' }
      ]
    },
    {
      id: 'verification', label: 'Verification', icon: 'bi-patch-check-fill', type: 'dropdown',
      items: [
        { id: 'verification-blo', label: 'BLO Verification' },
        { id: 'verification-avihit', label: 'Avihit Verification' },
        { id: 'verification-supervisor', label: 'Supervisor Verification' }
      ]
    },
    { id: 'duplicates', label: 'Duplicate Rectification', icon: 'bi-files', type: 'single', badge: duplicateGroupCount },
    {
      id: 'reports', label: 'Reports', icon: 'bi-bar-chart-line-fill', type: 'dropdown',
      items: [
        { id: 'reports-blo', label: 'BLO Report' },
        { id: 'reports-avihit', label: 'Avihit Report' },
        { id: 'reports-supervisor', label: 'Supervisor Report' }
      ]
    },
    { id: 'consolidated-report', label: 'Consolidated Summary', icon: 'bi-layout-three-columns', type: 'single' },
    { id: 'users', label: 'User Management', icon: 'bi-people-fill', type: 'single' },
  ];

  const initial = (user.Officer_Name || 'U').trim().charAt(0).toUpperCase();

  return (
    <>
      <div className={`sidebar-overlay ${isOpen ? 'show' : ''} d-lg-none`} onClick={() => setIsOpen(false)}></div>

      <aside className={`app-sidebar d-flex flex-column p-3 text-white ${isOpen ? 'show' : ''}`}>
        <div className="d-flex align-items-center justify-content-between mb-4 px-1 pt-1 flex-shrink-0">
          <div className="d-flex align-items-center gap-2">
            <div
              className="rounded-3 d-flex align-items-center justify-content-center shadow-sm"
              style={{ width: '38px', height: '38px', background: 'linear-gradient(135deg, #3b82f6 0%, #1d4ed8 100%)' }}
            >
              <i className="bi bi-shield-check text-white fs-5"></i>
            </div>
            <div>
              <div className="fw-bold lh-sm" style={{ fontSize: '0.92rem', letterSpacing: '0.02em' }}>ACCOUNT PORTAL</div>
              <div className="text-white-50" style={{ fontSize: '0.68rem' }}>DEO Balodabazar</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="btn btn-sm text-white-50 d-lg-none p-1"
            aria-label="Close navigation"
          >
            <i className="bi bi-x-lg"></i>
          </button>
        </div>

        <div className="sidebar-user-card mb-4 p-3 flex-shrink-0">
          <div className="d-flex align-items-center gap-3">
            <div
              className="rounded-circle d-flex align-items-center justify-content-center fw-bold flex-shrink-0 text-white"
              style={{
                width: '40px',
                height: '40px',
                background: 'linear-gradient(135deg, #38bdf8 0%, #2563eb 100%)',
                fontSize: '0.95rem'
              }}
            >
              {initial}
            </div>
            <div className="overflow-hidden">
              <div className="fw-semibold text-truncate small text-white">{user.Officer_Name}</div>
              <div className="d-flex align-items-center gap-2 mt-1">
                <span
                  className="badge rounded-pill text-uppercase fw-semibold"
                  style={{ fontSize: '0.6rem', backgroundColor: 'rgba(59, 130, 246, 0.2)', color: '#93c5fd', letterSpacing: '0.04em' }}
                >
                  {user.User_Type}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="text-uppercase text-white-50 fw-bold px-2 mb-2" style={{ fontSize: '0.65rem', letterSpacing: '0.08em' }}>
          Navigation
        </div>

        <ul className="nav nav-pills flex-column mb-auto">
          {menuSections.map((section) => {
            const isGroupActive = section.type === 'dropdown' && section.items?.some(i => i.id === currentPage);
            return (
              <li className="nav-item" key={section.id}>
                {section.type === 'single' ? (
                  <button
                    type="button"
                    onClick={() => { onNavigate(section.id); setIsOpen(false); }}
                    className={`nav-link w-100 text-start border-0 d-flex align-items-center justify-content-between ${currentPage === section.id ? 'active' : ''}`}
                  >
                    <span className="d-flex align-items-center">
                      <i className={`bi ${section.icon} me-3 fs-6`}></i>
                      <span>{section.label}</span>
                    </span>
                    {'badge' in section && typeof section.badge === 'number' && section.badge > 0 && (
                      <span
                        className={`badge rounded-pill tabular-nums ${
                          currentPage === section.id ? 'bg-white text-primary' : 'bg-warning text-dark'
                        }`}
                        style={{ fontSize: '0.68rem' }}
                      >
                        {section.badge}
                      </span>
                    )}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => toggleMenu(section.id)}
                      className={`nav-link w-100 text-start border-0 d-flex justify-content-between align-items-center ${isGroupActive ? 'text-white' : ''}`}
                      style={{ background: isGroupActive ? 'rgba(255,255,255,0.06)' : 'transparent' }}
                    >
                      <span className="d-flex align-items-center">
                        <i className={`bi ${section.icon} me-3 fs-6`}></i>
                        <span>{section.label}</span>
                      </span>
                      <i className={`bi bi-chevron-${openMenus[section.id] ? 'up' : 'down'}`} style={{ fontSize: '0.7rem' }}></i>
                    </button>
                    <div className={`ps-3 ms-2 border-start border-secondary border-opacity-25 ${openMenus[section.id] ? 'd-block my-1' : 'd-none'}`}>
                      {section.items?.map(subItem => (
                        <button
                          type="button"
                          key={subItem.id}
                          onClick={() => { onNavigate(subItem.id); setIsOpen(false); }}
                          className={`nav-link nav-sublink w-100 text-start border-0 py-2 ${currentPage === subItem.id ? 'active text-white' : 'text-white-50'}`}
                        >
                          {subItem.label}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>

        <div className="flex-shrink-0 mt-3 pt-3 border-top border-secondary border-opacity-25">
          <button
            type="button"
            onClick={onLogout}
            className="btn w-100 d-flex align-items-center justify-content-center py-2 btn-sm text-danger-emphasis"
            style={{ backgroundColor: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(239, 68, 68, 0.25)', color: '#fca5a5' }}
          >
            <i className="bi bi-box-arrow-right me-2"></i>
            Sign Out
          </button>
        </div>
      </aside>
    </>
  );
};

export default Sidebar;