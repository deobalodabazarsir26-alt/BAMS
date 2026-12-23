import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { User, BLOAccount, Bank, BankBranch, AppState, AccountCategory } from './types';
import { fetchAllData, updateAccountOnSheet, updateVerificationOnSheet, addBankOnSheet, addBranchOnSheet, updateUserOnSheet } from './services/dataService';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import AccountEntry from './pages/AccountEntry';
import Verification from './pages/Verification';
import Reports from './pages/Reports';
import ConsolidatedReport from './pages/ConsolidatedReport';
import UserManagement from './pages/UserManagement';
import Sidebar from './components/Sidebar';
import BLOApp from './pages/BLOApp';
import DuplicateRectification from './pages/DuplicateRectification';
import { ToastProvider, useToast } from './components/ToastContext';
import { AccountWithCategory, buildDuplicateAccountMap } from './utils/accountHelpers';

const categoryToStateKey: Record<AccountCategory, 'accounts' | 'avihitAccounts' | 'supervisorAccounts'> = {
  blo: 'accounts',
  avihit: 'avihitAccounts',
  supervisor: 'supervisorAccounts'
};

const AppContent: React.FC = () => {
  const { showToast } = useToast();

  const [state, setState] = useState<AppState>({
    currentUser: null,
    currentBLO: null,
    accounts: [],
    avihitAccounts: [],
    supervisorAccounts: [],
    banks: [],
    branches: [],
    users: [],
    departments: [],
    designations: []
  });

  const [currentPage, setCurrentPage] = useState('dashboard');
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isInitialized, setIsInitialized] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isMobileMode, setIsMobileMode] = useState(false);
  const [initialBLOStep, setInitialBLOStep] = useState<'login' | 'change-pin' | 'dashboard'>('login');
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);

  const loadData = useCallback(async (options?: { silent?: boolean }) => {
    const silent = Boolean(options?.silent);
    if (!silent) setIsLoading(true);
    try {
      const data = await fetchAllData();
      setState(prev => ({ ...prev, ...data }));
      setLastSyncedAt(new Date());
      if (silent) return true;
      return true;
    } catch (error) {
      console.error("Could not load data:", error);
      if (!silent) {
        showToast("Cloud Database Error. Please check your connection or API URL.", "error", 6000);
      }
      return false;
    } finally {
      if (!silent) setIsLoading(false);
      setIsInitialized(true);
    }
  }, [showToast]);

  useEffect(() => {
    loadData();
    if (!window.history.state?.view) {
      window.history.replaceState({ view: 'login' }, '', '#login');
    }
  }, [loadData]);

  const allAccountRecords = useMemo<AccountWithCategory[]>(() => [
    ...state.accounts.map(account => ({ account, category: 'blo' as AccountCategory })),
    ...state.avihitAccounts.map(account => ({ account, category: 'avihit' as AccountCategory })),
    ...state.supervisorAccounts.map(account => ({ account, category: 'supervisor' as AccountCategory }))
  ], [state.accounts, state.avihitAccounts, state.supervisorAccounts]);

  const duplicateAccountMap = useMemo(
    () => buildDuplicateAccountMap(allAccountRecords),
    [allAccountRecords]
  );

  const duplicateGroupCount = useMemo(() => {
    const currentUser = state.currentUser;
    if (!currentUser) return 0;
    const isAdmin = currentUser.User_Type === 'admin';
    const uid = String(currentUser.User_ID).trim();
    let count = 0;
    duplicateAccountMap.forEach(items => {
      if (items.length < 2) return;
      if (isAdmin || items.some(it => String(it.account.User_ID).trim() === uid)) {
        count++;
      }
    });
    return count;
  }, [duplicateAccountMap, state.currentUser]);

  const updateAccount = useCallback(async (updated: BLOAccount, type: AccountCategory, newBank?: Bank, newBranch?: BankBranch): Promise<boolean> => {
    setIsLoading(true);
    try {
      if (newBank) {
        await addBankOnSheet(newBank);
      }
      if (newBranch) {
        await addBranchOnSheet(newBranch);
      }

      const result = await updateAccountOnSheet(updated, type);
      if (result.success) {
        const listKey = categoryToStateKey[type];
        const savedRecord: BLOAccount = {
          ...updated,
          T_STMP_UPD: new Date().toISOString()
        };

        setState(prev => {
          const nextBanks = newBank && !prev.banks.some(b => String(b.Bank_ID) === String(newBank.Bank_ID))
            ? [...prev.banks, newBank]
            : prev.banks;
          const nextBranches = newBranch && !prev.branches.some(br => String(br.Branch_ID) === String(newBranch.Branch_ID))
            ? [...prev.branches, newBranch]
            : prev.branches;

          return {
            ...prev,
            banks: nextBanks,
            branches: nextBranches,
            [listKey]: prev[listKey].map(item =>
              String(item.BLO_ID) === String(savedRecord.BLO_ID) ? savedRecord : item
            )
          };
        });

        setLastSyncedAt(new Date());
        showToast("Account saved successfully.", "success");

        // When a new file was uploaded, silently refresh in background to swap local base64 for the Drive URL.
        if (String(updated.Account_Passbook_Doc || '').startsWith('data:')) {
          window.setTimeout(() => {
            loadData({ silent: true });
          }, 1200);
        }
        return true;
      } else {
        showToast("Failed to update: " + (result.message || "Unknown error"), "error", 6500);
        return false;
      }
    } catch (e: any) {
      showToast(e?.message || "Error updating record.", "error", 6000);
      return false;
    } finally {
      setIsLoading(false);
    }
  }, [loadData, showToast]);

  const handleVerify = useCallback(async (id: string, verified: 'yes' | 'no', type: AccountCategory): Promise<boolean> => {
    setIsLoading(true);
    try {
      const success = await updateVerificationOnSheet(id, verified, type);
      if (success) {
        const listKey = categoryToStateKey[type];
        const timestamp = new Date().toISOString();
        setState(prev => ({
          ...prev,
          [listKey]: prev[listKey].map(item =>
            String(item.BLO_ID) === String(id)
              ? { ...item, Verified: verified, T_STMP_UPD: timestamp }
              : item
          )
        }));
        setLastSyncedAt(new Date());
        showToast(
          verified === 'yes' ? "Account marked as Verified." : "Verification revoked.",
          verified === 'yes' ? "success" : "warning"
        );
        return true;
      }
      showToast("Failed to update verification status. Please try again.", "error");
      return false;
    } catch (err: any) {
      showToast(err?.message || "Error updating verification status.", "error");
      return false;
    } finally {
      setIsLoading(false);
    }
  }, [showToast]);

  const handleUpdateUser = useCallback(async (updatedUser: User): Promise<boolean> => {
    setIsLoading(true);
    try {
      const res = await updateUserOnSheet(updatedUser);
      if (res.success) {
        const savedUser: User = { ...updatedUser, T_STMP_UPD: new Date().toISOString() };
        setState(prev => ({
          ...prev,
          users: prev.users.map(u => String(u.User_ID) === String(savedUser.User_ID) ? savedUser : u),
          currentUser: prev.currentUser && String(prev.currentUser.User_ID) === String(savedUser.User_ID)
            ? savedUser
            : prev.currentUser
        }));
        setLastSyncedAt(new Date());
        showToast("Officer details updated successfully.", "success");
        return true;
      }
      showToast("Failed to update officer: " + (res.message || "Unknown error"), "error", 6000);
      return false;
    } catch (err: any) {
      showToast(err?.message || "Failed to update details. Check your network connection.", "error", 6000);
      return false;
    } finally {
      setIsLoading(false);
    }
  }, [showToast]);

  const handleManualRefresh = useCallback(async () => {
    const ok = await loadData();
    if (ok) {
      showToast("Data synced from cloud sheet.", "success");
    }
  }, [loadData, showToast]);

  const handleLogin = useCallback((u: User) => {
    setState(p => ({ ...p, currentUser: u }));
    setCurrentPage('dashboard');
    window.history.replaceState({ view: 'portal', page: 'dashboard', guard: true }, '', '#dashboard');
    window.history.pushState({ view: 'portal', page: 'dashboard' }, '', '#dashboard');
  }, []);

  const handleNavigate = useCallback((page: string) => {
    if (page === currentPage) {
      if (window.history.state?.detailId) {
        window.history.back();
      }
      return;
    }
    setCurrentPage(page);
    window.history.pushState({ view: 'portal', page }, '', `#${page}`);
  }, [currentPage]);

  const handleBLOLogin = useCallback((blo: BLOAccount, needsPinChange: boolean) => {
    const nextStep: 'change-pin' | 'dashboard' = needsPinChange ? 'change-pin' : 'dashboard';
    setState(p => ({ ...p, currentBLO: blo }));
    setInitialBLOStep(nextStep);
    setIsMobileMode(true);
    window.history.pushState({ view: 'blo', authStep: nextStep }, '', `#blo-${nextStep}`);
  }, []);

  const handleLogout = useCallback(() => {
    setState(p => ({ ...p, currentUser: null, currentBLO: null }));
    setIsMobileMode(false);
    setInitialBLOStep('login');
    setCurrentPage('dashboard');
    window.history.replaceState({ view: 'login' }, '', '#login');
  }, []);

  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      const histState = event.state;
      setIsSidebarOpen(false);

      if (!histState) return;

      if (histState.view === 'login') {
        setState(p => ({ ...p, currentBLO: null }));
        setInitialBLOStep('login');
        setIsMobileMode(false);
        return;
      }

      if (histState.view === 'blo') {
        setIsMobileMode(true);
        return;
      }

      if (histState.view === 'portal' && state.currentUser) {
        setIsMobileMode(false);
        if (histState.page) {
          setCurrentPage(histState.page);
        }
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [state.currentUser]);

  if (!isInitialized) return (
    <div className="min-vh-100 d-flex align-items-center justify-content-center auth-canvas p-3">
      <div className="card border shadow-sm px-5 py-4 text-center">
        <div
          className="rounded-3 d-inline-flex align-items-center justify-content-center mx-auto mb-3 text-white shadow-sm"
          style={{ width: '48px', height: '48px', background: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)' }}
        >
          <i className="bi bi-shield-check fs-4"></i>
        </div>
        <div className="fw-bold mb-1">Account Portal</div>
        <div className="d-flex align-items-center justify-content-center gap-2 text-muted small">
          <span className="spinner-border spinner-border-sm text-primary" role="status"></span>
          <span>Syncing cloud database...</span>
        </div>
      </div>
    </div>
  );

  if (isMobileMode) {
    return (
      <BLOApp
        accounts={state.accounts}
        banks={state.banks}
        branches={state.branches}
        departments={state.departments}
        designations={state.designations}
        duplicateAccountMap={duplicateAccountMap}
        initialBLO={state.currentBLO}
        initialAuthStep={initialBLOStep}
        onUpdateAccount={updateAccount}
        onSwitchToOfficerLogin={handleLogout}
        onLogout={handleLogout}
      />
    );
  }

  if (!state.currentUser) {
    return (
      <Login
        users={state.users}
        accounts={state.accounts}
        onLogin={handleLogin}
        onBLOLogin={handleBLOLogin}
      />
    );
  }

  const renderContent = () => {
    if (currentPage.startsWith('entry-')) {
      const type = currentPage.split('-')[1] as AccountCategory;
      const data = type === 'blo' ? state.accounts : type === 'avihit' ? state.avihitAccounts : state.supervisorAccounts;
      return (
        <AccountEntry
          key={type}
          type={type}
          accounts={data}
          user={state.currentUser!}
          banks={state.banks}
          branches={state.branches}
          departments={state.departments}
          designations={state.designations}
          duplicateAccountMap={duplicateAccountMap}
          onUpdate={updateAccount}
        />
      );
    }
    if (currentPage.startsWith('verification-')) {
      const type = currentPage.split('-')[1] as AccountCategory;
      const data = type === 'blo' ? state.accounts : type === 'avihit' ? state.avihitAccounts : state.supervisorAccounts;
      return (
        <Verification
          key={type}
          type={type}
          accounts={data}
          user={state.currentUser!}
          banks={state.banks}
          branches={state.branches}
          departments={state.departments}
          designations={state.designations}
          duplicateAccountMap={duplicateAccountMap}
          onVerify={handleVerify}
        />
      );
    }
    if (currentPage.startsWith('reports-')) {
      const type = currentPage.split('-')[1] as AccountCategory;
      const data = type === 'blo' ? state.accounts : type === 'avihit' ? state.avihitAccounts : state.supervisorAccounts;
      return (
        <Reports
          key={type}
          type={type}
          accounts={data}
          bloAccounts={state.accounts}
          avihitAccounts={state.avihitAccounts}
          supervisorAccounts={state.supervisorAccounts}
          banks={state.banks}
          branches={state.branches}
          users={state.users}
          user={state.currentUser!}
        />
      );
    }

    switch (currentPage) {
      case 'dashboard':
        return (
          <Dashboard
            user={state.currentUser!}
            bloAccounts={state.accounts}
            avihitAccounts={state.avihitAccounts}
            supervisorAccounts={state.supervisorAccounts}
            duplicateGroupCount={duplicateGroupCount}
            lastSyncedAt={lastSyncedAt}
            onRefresh={handleManualRefresh}
            onNavigate={handleNavigate}
          />
        );
      case 'duplicates':
        return (
          <DuplicateRectification
            user={state.currentUser!}
            banks={state.banks}
            branches={state.branches}
            designations={state.designations}
            duplicateAccountMap={duplicateAccountMap}
            onUpdateAccount={updateAccount}
            onVerify={handleVerify}
          />
        );
      case 'consolidated-report':
        return (
          <ConsolidatedReport
            user={state.currentUser!}
            bloAccounts={state.accounts}
            avihitAccounts={state.avihitAccounts}
            supervisorAccounts={state.supervisorAccounts}
          />
        );
      case 'users':
        return (
          <UserManagement
            currentUser={state.currentUser!}
            users={state.users}
            onUpdateUser={handleUpdateUser}
          />
        );
      default:
        return (
          <Dashboard
            user={state.currentUser!}
            bloAccounts={state.accounts}
            avihitAccounts={state.avihitAccounts}
            supervisorAccounts={state.supervisorAccounts}
            duplicateGroupCount={duplicateGroupCount}
            lastSyncedAt={lastSyncedAt}
            onRefresh={handleManualRefresh}
            onNavigate={handleNavigate}
          />
        );
    }
  };

  const mobilePageTitle = (() => {
    const titles: Record<string, string> = {
      dashboard: 'Dashboard',
      'entry-blo': 'BLO Entry',
      'entry-avihit': 'Avihit Entry',
      'entry-supervisor': 'Supervisor Entry',
      'verification-blo': 'BLO Audit',
      'verification-avihit': 'Avihit Audit',
      'verification-supervisor': 'Supervisor Audit',
      duplicates: 'Duplicates',
      'reports-blo': 'BLO Report',
      'reports-avihit': 'Avihit Report',
      'reports-supervisor': 'Supervisor Report',
      'consolidated-report': 'Summary',
      users: 'Users'
    };
    return titles[currentPage] || 'Account Portal';
  })();

  return (
    <div className="app-container">
      {isLoading && (
        <div
          className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center"
          style={{ zIndex: 1090, backgroundColor: 'rgba(15, 23, 42, 0.18)', backdropFilter: 'blur(2px)' }}
        >
          <div className="bg-white border shadow-lg rounded-pill px-4 py-2 d-flex align-items-center gap-2">
            <span className="spinner-border spinner-border-sm text-primary" role="status"></span>
            <span className="small fw-semibold text-dark">Please wait...</span>
          </div>
        </div>
      )}
      <Sidebar user={state.currentUser!} currentPage={currentPage} onNavigate={handleNavigate} isOpen={isSidebarOpen} setIsOpen={setIsSidebarOpen} onLogout={handleLogout} duplicateGroupCount={duplicateGroupCount} />
      <main className="main-content">
        <header className="d-lg-none mobile-topbar sticky-top p-2 px-3 mb-3 d-flex justify-content-between align-items-center rounded-4" style={{ top: '0.75rem', zIndex: 990 }}>
          <div className="d-flex align-items-center gap-2">
            <div
              className="rounded-2 d-flex align-items-center justify-content-center text-white"
              style={{ width: '32px', height: '32px', background: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)' }}
            >
              <i className="bi bi-shield-check"></i>
            </div>
            <div>
              <div className="fw-bold lh-1" style={{ fontSize: '0.9rem' }}>{mobilePageTitle}</div>
              <div className="text-muted" style={{ fontSize: '0.68rem' }}>Account Portal</div>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-light border btn-sm px-2"
            onClick={() => setIsSidebarOpen(true)}
            aria-label="Open menu"
          >
            <i className="bi bi-list fs-5"></i>
          </button>
        </header>
        <div key={currentPage} className="animate-fade-in">
          {renderContent()}
        </div>
      </main>
    </div>
  );
};

const App: React.FC = () => (
  <ToastProvider>
    <AppContent />
  </ToastProvider>
);

export default App;