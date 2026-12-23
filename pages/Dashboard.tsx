import React, { useState, useMemo } from 'react';
import { BLOAccount, User, UserType } from '../types';
import { API_URL, safeFetch } from '../services/dataService';
import { useToast } from '../components/ToastContext';
import { getAccountStatus } from '../utils/accountHelpers';

interface MigrationLog {
  id: string;
  name: string;
  status: 'pending' | 'processing' | 'success' | 'error';
  message: string;
  type: string;
  data: BLOAccount;
}

interface DashboardProps {
  user: User;
  bloAccounts: BLOAccount[];
  avihitAccounts: BLOAccount[];
  supervisorAccounts: BLOAccount[];
  duplicateGroupCount?: number;
  lastSyncedAt: Date | null;
  onRefresh: () => void;
  onNavigate: (page: string) => void;
}

const Dashboard: React.FC<DashboardProps> = ({
  user,
  bloAccounts,
  avihitAccounts,
  supervisorAccounts,
  duplicateGroupCount = 0,
  lastSyncedAt,
  onRefresh,
  onNavigate
}) => {
  const { showToast } = useToast();
  const [isRenaming, setIsRenaming] = useState(false);
  const [migrationLogs, setMigrationLogs] = useState<MigrationLog[]>([]);
  const [migrationProgress, setMigrationProgress] = useState(0);

  const runMigration = async (itemsToProcess: MigrationLog[]) => {
    if (itemsToProcess.length === 0) return;

    if (!window.confirm(`Ready to process ${itemsToProcess.length} records. Continue?`)) return;

    setIsRenaming(true);
    if (migrationLogs.length === 0 || itemsToProcess.length === migrationLogs.length) {
      setMigrationLogs(itemsToProcess);
    } else {
      setMigrationLogs(prev => prev.map(log => {
        const toRetry = itemsToProcess.find(it => it.id === log.id);
        return toRetry ? { ...log, status: 'pending', message: 'Waiting (Retry)' } : log;
      }));
    }

    setMigrationProgress(0);

    const CHUNK_SIZE = 100;
    let successCount = 0;
    let errorCount = 0;

    for (let i = 0; i < itemsToProcess.length; i += CHUNK_SIZE) {
      const chunk = itemsToProcess.slice(i, i + CHUNK_SIZE);

      setMigrationLogs(prev => prev.map(log =>
        chunk.find(c => c.id === log.id) ? { ...log, status: 'processing', message: 'Processing batch...' } : log
      ));

      try {
        const payload = chunk.map(item => {
          const a = item.data;
          const partNo = a.Part_No || a.Sector_No || 'NA';
          const newName = `${item.type}_${a.AC_No}_${partNo}_${a.Mobile}`;
          return {
            url: a.Account_Passbook_Doc,
            newName,
            id: item.id,
            type: item.type
          };
        });

        const data = await safeFetch(API_URL, {
          method: 'POST',
          body: JSON.stringify({ action: 'renameBatch', payload })
        });

        if (data && data.results) {
          data.results.forEach((r: { success: boolean }) => {
            if (r.success) successCount++;
            else errorCount++;
          });

          setMigrationLogs(prev => prev.map(log => {
            const found = data.results.find((r: { id: string; success: boolean; skipped?: boolean; error?: string }) => r.id === log.id);
            if (found) {
              return {
                ...log,
                status: found.success ? 'success' : 'error',
                message: found.success ? (found.skipped ? 'Already Sync' : 'Done') : (found.error || 'Failed')
              };
            }
            return log;
          }));
        } else {
          throw new Error(data?.error || "Batch failed on server");
        }
      } catch (e: any) {
        errorCount += chunk.length;
        console.error("Chunk Error:", e);
        setMigrationLogs(prev => prev.map(log =>
          chunk.find(c => c.id === log.id) ? { ...log, status: 'error', message: e.message || 'Error' } : log
        ));
      }

      setMigrationProgress(Math.round(((i + chunk.length) / itemsToProcess.length) * 100));
    }

    setIsRenaming(false);
    showToast(
      `Migration finished: ${successCount} succeeded${errorCount > 0 ? `, ${errorCount} failed` : ''}.`,
      errorCount > 0 ? 'warning' : 'success',
      6000
    );
  };

  const handleRenameExistingFiles = async () => {
    try {
      const allMigrationItems: MigrationLog[] = [
        ...(bloAccounts || []).map(a => ({ id: a.BLO_ID, name: a.BLO_Name, status: 'pending' as const, message: 'Waiting', type: 'BLO', data: a })),
        ...(avihitAccounts || []).map(a => ({ id: a.BLO_ID, name: a.BLO_Name, status: 'pending' as const, message: 'Waiting', type: 'Avihit', data: a })),
        ...(supervisorAccounts || []).map(a => ({ id: a.BLO_ID, name: a.BLO_Name, status: 'pending' as const, message: 'Waiting', type: 'Supervisor', data: a }))
      ].filter(item => {
        const doc = String(item?.data?.Account_Passbook_Doc || '');
        return doc.includes('drive.google.com') || (doc.length > 20 && !doc.includes(' '));
      });

      if (allMigrationItems.length === 0) {
        showToast("Found 0 Drive files to migrate.", "warning");
        return;
      }

      await runMigration(allMigrationItems);
    } catch (criticalError: any) {
      console.error("Critical Migration Error:", criticalError);
      showToast("Migration error: " + criticalError.message, "error", 6000);
      setIsRenaming(false);
    }
  };

  const handleRetryFailed = () => {
    const failedItems = migrationLogs.filter(log => log.status === 'error');
    if (failedItems.length === 0) {
      showToast("No failed records found to retry.", "info");
      return;
    }
    runMigration(failedItems);
  };

  const filteredAccounts = useMemo(() => {
    const allAccounts = [...bloAccounts, ...avihitAccounts, ...supervisorAccounts];
    return user.User_Type === UserType.ADMIN
      ? allAccounts
      : allAccounts.filter(a => String(a.User_ID).trim() === String(user.User_ID).trim());
  }, [bloAccounts, avihitAccounts, supervisorAccounts, user.User_ID, user.User_Type]);

  const { total, notEntered, pendingVerification, verified } = useMemo(() => {
    let ne = 0;
    let pv = 0;
    let v = 0;
    filteredAccounts.forEach(a => {
      const status = getAccountStatus(a);
      if (status === 'verified') v++;
      else if (status === 'pending') pv++;
      else ne++;
    });
    return { total: filteredAccounts.length, notEntered: ne, pendingVerification: pv, verified: v };
  }, [filteredAccounts]);

  const stats = [
    { label: 'Total Accounts', value: total, icon: 'bi-people', color: 'primary', target: 'consolidated-report' },
    { label: 'Not Entered', value: notEntered, icon: 'bi-pencil-square', color: 'danger', target: 'entry-blo' },
    { label: 'Pending Verification', value: pendingVerification, icon: 'bi-clock-history', color: 'warning', target: 'verification-blo' },
    { label: 'Verified', value: verified, icon: 'bi-check-circle', color: 'success', target: 'reports-blo' }
  ];

  const completionPct = total > 0 ? Math.round(((verified + pendingVerification) / total) * 100) : 0;
  const verifyPct = total > 0 ? Math.round((verified / total) * 100) : 0;

  const officerInitial = (user.Officer_Name || 'U').trim().charAt(0).toUpperCase();

  return (
    <div className="container-fluid px-0 py-1">
      <div className="card p-4 mb-4">
        <div className="d-flex flex-column flex-sm-row justify-content-between align-items-sm-center gap-3">
          <div className="d-flex align-items-center gap-3">
            <div
              className="rounded-4 d-flex align-items-center justify-content-center fw-bold text-white shadow-sm flex-shrink-0"
              style={{
                width: '50px',
                height: '50px',
                fontSize: '1.15rem',
                background: 'linear-gradient(135deg, #2563eb 0%, #1e40af 100%)'
              }}
            >
              {officerInitial}
            </div>
            <div>
              <h3 className="fw-bold mb-1" style={{ letterSpacing: '-0.02em' }}>Welcome, {user.Officer_Name}</h3>
              <div className="d-flex flex-wrap align-items-center gap-2 text-muted small">
                <span>{user.Designation}</span>
                {lastSyncedAt && (
                  <span className="badge bg-success-subtle text-success rounded-pill fw-semibold px-2 py-1">
                    <span className="status-dot bg-success"></span>
                    Synced {lastSyncedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="btn btn-outline-primary btn-sm px-3 py-2 fw-semibold align-self-start align-self-sm-center"
          >
            <i className="bi bi-arrow-clockwise me-1"></i>
            Sync Data
          </button>
        </div>
      </div>

      {duplicateGroupCount > 0 && (
        <div className="alert alert-warning border-warning-subtle shadow-sm rounded-4 d-flex flex-column flex-sm-row justify-content-between align-items-sm-center gap-2 mb-4 px-4 py-3">
          <div className="d-flex align-items-center gap-3">
            <span className="bg-warning text-dark rounded-3 d-inline-flex align-items-center justify-content-center flex-shrink-0" style={{ width: '38px', height: '38px' }}>
              <i className="bi bi-files fs-5"></i>
            </span>
            <div>
              <div className="fw-bold text-dark small">
                {duplicateGroupCount} Duplicate Account {duplicateGroupCount === 1 ? 'Group' : 'Groups'} Detected
              </div>
              <div className="extra-small text-muted">
                Compare matching accounts side by side with passbook previews and rectify typos.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('duplicates')}
            className="btn btn-warning btn-sm fw-bold px-3 align-self-start align-self-sm-center flex-shrink-0"
          >
            <i className="bi bi-tools me-1"></i>Rectify Now
          </button>
        </div>
      )}

      <div className="row g-3 mb-4">
        {stats.map((stat, idx) => (
          <div key={idx} className="col-12 col-sm-6 col-xl-3">
            <button
              type="button"
              onClick={() => onNavigate(stat.target)}
              className="card card-interactive h-100 w-100 p-4 text-start bg-white"
            >
              <div className="d-flex align-items-center justify-content-between mb-3">
                <div className={`bg-${stat.color}-subtle text-${stat.color} rounded-3 d-flex align-items-center justify-content-center`} style={{ width: '44px', height: '44px' }}>
                  <i className={`bi ${stat.icon} fs-5`}></i>
                </div>
                <i className="bi bi-arrow-up-right text-muted opacity-50 small"></i>
              </div>
              <div className="text-muted text-uppercase fw-bold mb-1" style={{ fontSize: '0.68rem', letterSpacing: '0.06em' }}>
                {stat.label}
              </div>
              <div className="fw-bold fs-2 text-dark tabular-nums lh-1">{stat.value}</div>
            </button>
          </div>
        ))}
      </div>

      <div className="row g-4">
        <div className="col-12 col-lg-8">
          <div className="card h-100 p-4">
            <div className="d-flex justify-content-between align-items-center mb-4">
              <h5 className="fw-bold mb-0 d-flex align-items-center">
                <i className="bi bi-activity me-2 text-primary"></i>
                System Overview
              </h5>
              <span className="badge bg-light text-secondary border rounded-pill px-3 py-1 fw-semibold">
                {user.User_Type === UserType.ADMIN ? 'District Wide' : 'Assigned Area'}
              </span>
            </div>

            <div className="row g-3 mb-4">
              <div className="col-md-6">
                <div className="p-3 rounded-4 border bg-light-subtle h-100">
                  <div className="d-flex justify-content-between align-items-center small fw-semibold mb-2">
                    <span className="text-secondary">Data Entry Progress</span>
                    <span className="badge bg-primary-subtle text-primary rounded-pill tabular-nums">{completionPct}%</span>
                  </div>
                  <div className="progress rounded-pill bg-secondary bg-opacity-10" style={{ height: '9px' }}>
                    <div className="progress-bar rounded-pill bg-primary" style={{ width: `${completionPct}%` }}></div>
                  </div>
                  <div className="extra-small text-muted mt-2 tabular-nums">
                    <strong className="text-dark">{verified + pendingVerification}</strong> of {total} accounts entered
                  </div>
                </div>
              </div>
              <div className="col-md-6">
                <div className="p-3 rounded-4 border bg-light-subtle h-100">
                  <div className="d-flex justify-content-between align-items-center small fw-semibold mb-2">
                    <span className="text-secondary">Verification Progress</span>
                    <span className="badge bg-success-subtle text-success rounded-pill tabular-nums">{verifyPct}%</span>
                  </div>
                  <div className="progress rounded-pill bg-secondary bg-opacity-10" style={{ height: '9px' }}>
                    <div className="progress-bar rounded-pill bg-success" style={{ width: `${verifyPct}%` }}></div>
                  </div>
                  <div className="extra-small text-muted mt-2 tabular-nums">
                    <strong className="text-dark">{verified}</strong> of {total} accounts verified
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-4 border overflow-hidden">
              <div className="table-responsive">
                <table className="table table-borderless align-middle mb-0">
                  <tbody>
                    <tr className="border-bottom">
                      <td className="ps-3 py-3 text-muted small">Officer Name</td>
                      <td className="pe-3 py-3 text-end fw-semibold small text-dark">{user.Officer_Name}</td>
                    </tr>
                    <tr className="border-bottom">
                      <td className="ps-3 py-3 text-muted small">Designation</td>
                      <td className="pe-3 py-3 text-end fw-semibold small text-dark">{user.Designation}</td>
                    </tr>
                    <tr className="border-bottom">
                      <td className="ps-3 py-3 text-muted small">Mobile Number</td>
                      <td className="pe-3 py-3 text-end fw-semibold small font-monospace text-dark">{user.Mobile}</td>
                    </tr>
                    <tr>
                      <td className="ps-3 py-3 text-muted small">Access Scope</td>
                      <td className="pe-3 py-3 text-end fw-semibold small text-dark">
                        {user.User_Type === UserType.ADMIN ? 'All Tehsils & Categories' : 'Mapped Area'}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {user.User_Type === UserType.ADMIN && (
              <div className="mt-4 pt-4 border-top">
                <h6 className="fw-bold text-uppercase extra-small text-secondary mb-3" style={{ letterSpacing: '0.06em' }}>
                  Administrator Utilities
                </h6>
                <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 p-3 border bg-light-subtle rounded-4 mb-3">
                  <div>
                    <div className="fw-bold small">Rename Legacy Drive Files</div>
                    <div className="extra-small text-muted">Standardize existing passbook filenames on Google Drive with progress tracking.</div>
                  </div>
                  <div className="d-flex gap-2">
                    {migrationLogs.some(log => log.status === 'error') && !isRenaming && (
                      <button
                        onClick={handleRetryFailed}
                        className="btn btn-warning btn-sm fw-semibold shadow-sm"
                      >
                        <i className="bi bi-arrow-clockwise me-1"></i>
                        Retry Failed
                      </button>
                    )}
                    <button
                      onClick={handleRenameExistingFiles}
                      disabled={isRenaming}
                      className="btn btn-outline-primary btn-sm fw-semibold"
                    >
                      {isRenaming ? <><i className="bi bi-arrow-repeat spin me-2"></i>Processing...</> : 'Start Migration'}
                    </button>
                  </div>
                </div>

                {isRenaming && (
                  <div className="mb-3">
                    <div className="d-flex justify-content-between small fw-semibold mb-1">
                      <span>Overall Progress</span>
                      <span className="tabular-nums">{migrationProgress}%</span>
                    </div>
                    <div className="progress rounded-pill" style={{ height: '8px' }}>
                      <div className="progress-bar progress-bar-striped progress-bar-animated" style={{ width: `${migrationProgress}%` }}></div>
                    </div>
                  </div>
                )}

                {migrationLogs.length > 0 && (
                  <div className="border rounded-4 overflow-hidden">
                    <div className="bg-dark text-white px-3 py-2 small fw-semibold d-flex justify-content-between">
                      <span>Migration Activity Log</span>
                      <span className="tabular-nums">{migrationLogs.filter(l => l.status === 'success').length} / {migrationLogs.length} Done</span>
                    </div>
                    <div className="p-0" style={{ maxHeight: '200px', overflowY: 'auto', backgroundColor: '#f8fafc' }}>
                      <table className="table table-sm table-hover mb-0 extra-small">
                        <thead className="table-light sticky-top">
                          <tr>
                            <th className="ps-3">Type</th>
                            <th>Officer</th>
                            <th>Status</th>
                            <th>Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {migrationLogs.map((log, idx) => (
                            <tr key={idx}>
                              <td className="ps-3"><span className="badge bg-secondary-subtle text-secondary">{log.type}</span></td>
                              <td className="fw-semibold">{log.name}</td>
                              <td>
                                {log.status === 'pending' && <span className="text-muted">Waiting</span>}
                                {log.status === 'processing' && <span className="text-primary fw-bold">Processing...</span>}
                                {log.status === 'success' && <span className="text-success"><i className="bi bi-check-circle-fill me-1"></i>Renamed</span>}
                                {log.status === 'error' && <span className="text-danger"><i className="bi bi-x-circle-fill me-1"></i>Failed</span>}
                              </td>
                              <td className="text-muted">{log.message}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="col-12 col-lg-4">
          <div className="card h-100 p-4 border-0 panel-gradient-primary text-white shadow-lg d-flex flex-column">
            <div className="d-flex justify-content-between align-items-start mb-1">
              <h5 className="fw-bold mb-0">Quick Summary</h5>
              <span className="badge rounded-pill" style={{ backgroundColor: 'rgba(255,255,255,0.16)' }}>Live</span>
            </div>
            <p className="extra-small opacity-75 mb-4">
              Last synchronized {lastSyncedAt ? lastSyncedAt.toLocaleString() : new Date().toLocaleDateString()}
            </p>
            <div className="d-flex flex-column gap-3 mb-4">
              <div className="d-flex align-items-center p-2 px-3 rounded-3" style={{ backgroundColor: 'rgba(255,255,255,0.08)' }}>
                <div className="rounded-3 d-flex align-items-center justify-content-center me-3 flex-shrink-0" style={{ width: '38px', height: '38px', backgroundColor: 'rgba(248,113,113,0.22)' }}>
                  <i className="bi bi-pencil text-white"></i>
                </div>
                <div className="flex-grow-1">
                  <div className="fw-semibold small lh-sm">Not Entered</div>
                  <div className="extra-small opacity-75">Need bank details</div>
                </div>
                <div className="fw-bold fs-5 tabular-nums">{notEntered}</div>
              </div>
              <div className="d-flex align-items-center p-2 px-3 rounded-3" style={{ backgroundColor: 'rgba(255,255,255,0.08)' }}>
                <div className="rounded-3 d-flex align-items-center justify-content-center me-3 flex-shrink-0" style={{ width: '38px', height: '38px', backgroundColor: 'rgba(251,191,36,0.24)' }}>
                  <i className="bi bi-clock-history text-white"></i>
                </div>
                <div className="flex-grow-1">
                  <div className="fw-semibold small lh-sm">Pending Audit</div>
                  <div className="extra-small opacity-75">Awaiting verification</div>
                </div>
                <div className="fw-bold fs-5 tabular-nums">{pendingVerification}</div>
              </div>
              <div className="d-flex align-items-center p-2 px-3 rounded-3" style={{ backgroundColor: 'rgba(255,255,255,0.08)' }}>
                <div className="rounded-3 d-flex align-items-center justify-content-center me-3 flex-shrink-0" style={{ width: '38px', height: '38px', backgroundColor: 'rgba(52,211,153,0.24)' }}>
                  <i className="bi bi-patch-check text-white"></i>
                </div>
                <div className="flex-grow-1">
                  <div className="fw-semibold small lh-sm">Verified</div>
                  <div className="extra-small opacity-75">Completed records</div>
                </div>
                <div className="fw-bold fs-5 tabular-nums">{verified}</div>
              </div>
            </div>
            <div className="mt-auto d-grid gap-2">
              <button
                type="button"
                onClick={() => onNavigate('consolidated-report')}
                className="btn btn-light py-2 fw-bold shadow-sm"
              >
                <i className="bi bi-bar-chart-line me-1"></i>
                View Reports
              </button>
              <button
                type="button"
                onClick={() => onNavigate('verification-blo')}
                className="btn btn-outline-light py-2 fw-semibold"
              >
                <i className="bi bi-patch-check me-1"></i>
                Open Verification
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Dashboard;
