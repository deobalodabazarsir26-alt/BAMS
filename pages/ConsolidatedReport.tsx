import React, { useMemo } from 'react';
import { BLOAccount, User, UserType } from '../types';
import * as XLSX from 'xlsx';

interface ConsolidatedReportProps {
  user: User;
  bloAccounts: BLOAccount[];
  avihitAccounts: BLOAccount[];
  supervisorAccounts: BLOAccount[];
}

const ConsolidatedReport: React.FC<ConsolidatedReportProps> = ({ user, bloAccounts, avihitAccounts, supervisorAccounts }) => {
  const isAdmin = user.User_Type === UserType.ADMIN;

  const filterByContext = (list: BLOAccount[]) => {
    return isAdmin 
      ? list 
      : list.filter(a => String(a.User_ID).trim() === String(user.User_ID).trim());
  };

  const tehsilSummary = useMemo(() => {
    const contextBlo = filterByContext(bloAccounts);
    const contextAvihit = filterByContext(avihitAccounts);
    const contextSup = filterByContext(supervisorAccounts);

    const allTehsils = Array.from(new Set([
      ...contextBlo.map(a => a.Tehsil),
      ...contextAvihit.map(a => a.Tehsil),
      ...contextSup.map(a => a.Tehsil)
    ])).filter(t => t && t.trim() !== '').sort();

    return allTehsils.map(tehsil => {
      const getStats = (list: BLOAccount[]) => {
        const tAccounts = list.filter(a => a.Tehsil === tehsil);
        const target = tAccounts.length;
        const entry = tAccounts.filter(a => a.Account_Number && String(a.Account_Number).trim() !== '').length;
        const verified = tAccounts.filter(a => a.Verified === 'yes').length;
        return { target, entry, verified, remaining: target - entry };
      };

      return {
        tehsil,
        blo: getStats(contextBlo),
        avihit: getStats(contextAvihit),
        supervisor: getStats(contextSup)
      };
    });
  }, [bloAccounts, avihitAccounts, supervisorAccounts, isAdmin, user.User_ID]);

  const totals = useMemo(() => {
    return tehsilSummary.reduce((acc, row) => ({
      blo: { 
        target: acc.blo.target + row.blo.target, 
        entry: acc.blo.entry + row.blo.entry, 
        verified: acc.blo.verified + row.blo.verified,
        remaining: acc.blo.remaining + row.blo.remaining 
      },
      avihit: { 
        target: acc.avihit.target + row.avihit.target, 
        entry: acc.avihit.entry + row.avihit.entry, 
        verified: acc.avihit.verified + row.avihit.verified,
        remaining: acc.avihit.remaining + row.avihit.remaining 
      },
      supervisor: { 
        target: acc.supervisor.target + row.supervisor.target, 
        entry: acc.supervisor.entry + row.supervisor.entry, 
        verified: acc.supervisor.verified + row.supervisor.verified,
        remaining: acc.supervisor.remaining + row.supervisor.remaining 
      }
    }), {
      blo: { target: 0, entry: 0, verified: 0, remaining: 0 },
      avihit: { target: 0, entry: 0, verified: 0, remaining: 0 },
      supervisor: { target: 0, entry: 0, verified: 0, remaining: 0 }
    });
  }, [tehsilSummary]);

  const handleExportExcel = () => {
    const exportData = tehsilSummary.map(row => ({
      'Tehsil': row.tehsil,
      'BLO Target': row.blo.target, 'BLO Entry': row.blo.entry, 'BLO Verified': row.blo.verified, 'BLO Remaining': row.blo.remaining,
      'Avihit Target': row.avihit.target, 'Avihit Entry': row.avihit.entry, 'Avihit Verified': row.avihit.verified, 'Avihit Remaining': row.avihit.remaining,
      'Supervisor Target': row.supervisor.target, 'Supervisor Entry': row.supervisor.entry, 'Supervisor Verified': row.supervisor.verified, 'Supervisor Remaining': row.supervisor.remaining
    }));

    const ws = XLSX.utils.json_to_sheet(exportData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Consolidated Summary");
    XLSX.writeFile(wb, "Consolidated_Tehsil_Summary.xlsx");
  };

  const bloPct = Math.round((totals.blo.entry / (totals.blo.target || 1)) * 100);
  const avihitPct = Math.round((totals.avihit.entry / (totals.avihit.target || 1)) * 100);
  const supPct = Math.round((totals.supervisor.entry / (totals.supervisor.target || 1)) * 100);

  return (
    <div className="container-fluid px-0 py-1 pb-5">
      <div className="card p-4 mb-4 d-flex flex-column flex-sm-row justify-content-between align-items-sm-center gap-3">
        <div>
          <h3 className="fw-bold mb-1" style={{ letterSpacing: '-0.02em' }}>Consolidated Tehsil Summary</h3>
          <p className="text-muted small mb-0">Cross-category comparison of Target vs Actual entries.</p>
        </div>
        <button onClick={handleExportExcel} className="btn btn-outline-success btn-sm px-3 py-2 fw-semibold align-self-start align-self-sm-center">
          <i className="bi bi-file-earmark-excel me-1"></i>Export Summary
        </button>
      </div>

      <div className="row g-3 mb-4">
        <div className="col-md-4">
          <div className="card p-4 h-100">
            <div className="d-flex justify-content-between align-items-center mb-2">
              <span className="text-muted text-uppercase fw-bold" style={{ fontSize: '0.68rem', letterSpacing: '0.06em' }}>BLO Completion</span>
              <span className="badge bg-primary-subtle text-primary rounded-pill tabular-nums">{bloPct}%</span>
            </div>
            <div className="fw-bold fs-3 text-dark tabular-nums mb-2">{totals.blo.entry} <span className="fs-6 text-muted fw-normal">/ {totals.blo.target}</span></div>
            <div className="progress rounded-pill bg-secondary bg-opacity-10" style={{ height: '7px' }}>
              <div className="progress-bar rounded-pill bg-primary" style={{ width: `${bloPct}%` }}></div>
            </div>
          </div>
        </div>
        <div className="col-md-4">
          <div className="card p-4 h-100">
            <div className="d-flex justify-content-between align-items-center mb-2">
              <span className="text-muted text-uppercase fw-bold" style={{ fontSize: '0.68rem', letterSpacing: '0.06em' }}>Avihit Completion</span>
              <span className="badge bg-info-subtle text-info-emphasis rounded-pill tabular-nums">{avihitPct}%</span>
            </div>
            <div className="fw-bold fs-3 text-dark tabular-nums mb-2">{totals.avihit.entry} <span className="fs-6 text-muted fw-normal">/ {totals.avihit.target}</span></div>
            <div className="progress rounded-pill bg-secondary bg-opacity-10" style={{ height: '7px' }}>
              <div className="progress-bar rounded-pill bg-info" style={{ width: `${avihitPct}%` }}></div>
            </div>
          </div>
        </div>
        <div className="col-md-4">
          <div className="card p-4 h-100">
            <div className="d-flex justify-content-between align-items-center mb-2">
              <span className="text-muted text-uppercase fw-bold" style={{ fontSize: '0.68rem', letterSpacing: '0.06em' }}>Supervisor Completion</span>
              <span className="badge bg-success-subtle text-success rounded-pill tabular-nums">{supPct}%</span>
            </div>
            <div className="fw-bold fs-3 text-dark tabular-nums mb-2">{totals.supervisor.entry} <span className="fs-6 text-muted fw-normal">/ {totals.supervisor.target}</span></div>
            <div className="progress rounded-pill bg-secondary bg-opacity-10" style={{ height: '7px' }}>
              <div className="progress-bar rounded-pill bg-success" style={{ width: `${supPct}%` }}></div>
            </div>
          </div>
        </div>
      </div>

      <div className="card overflow-hidden">
        <div className="table-responsive">
          <table className="table table-bordered align-middle mb-0 text-center tabular-nums">
            <thead>
              <tr className="extra-small fw-bold" style={{ letterSpacing: '0.04em' }}>
                <th rowSpan={2} className="align-middle bg-light text-start ps-4 text-secondary" style={{ minWidth: '160px' }}>TEHSIL NAME</th>
                <th colSpan={4} className="bg-primary-subtle text-primary py-2 border-bottom-0">BLO (PARTS)</th>
                <th colSpan={4} className="bg-info-subtle text-info-emphasis py-2 border-bottom-0">AVIHIT (PARTS)</th>
                <th colSpan={4} className="bg-success-subtle text-success py-2 border-bottom-0">SUPERVISOR (SECTORS)</th>
              </tr>
              <tr className="extra-small fw-semibold" style={{ fontSize: '0.68rem' }}>
                <th className="bg-primary text-white py-2">Target</th>
                <th className="bg-primary text-white py-2">Entry</th>
                <th className="bg-primary text-white py-2">Verf.</th>
                <th className="bg-primary text-white py-2">Rem.</th>
                <th className="bg-info text-white py-2">Target</th>
                <th className="bg-info text-white py-2">Entry</th>
                <th className="bg-info text-white py-2">Verf.</th>
                <th className="bg-info text-white py-2">Rem.</th>
                <th className="bg-success text-white py-2">Target</th>
                <th className="bg-success text-white py-2">Entry</th>
                <th className="bg-success text-white py-2">Verf.</th>
                <th className="bg-success text-white py-2">Rem.</th>
              </tr>
            </thead>
            <tbody className="small">
              {tehsilSummary.map(row => (
                <tr key={row.tehsil}>
                  <td className="text-start ps-4 fw-semibold text-dark">{row.tehsil}</td>
                  <td>{row.blo.target}</td>
                  <td>{row.blo.entry}</td>
                  <td className="text-success fw-medium">{row.blo.verified}</td>
                  <td className={`fw-bold ${row.blo.remaining > 0 ? 'text-danger' : 'text-success'}`}>{row.blo.remaining}</td>
                  <td>{row.avihit.target}</td>
                  <td>{row.avihit.entry}</td>
                  <td className="text-success fw-medium">{row.avihit.verified}</td>
                  <td className={`fw-bold ${row.avihit.remaining > 0 ? 'text-danger' : 'text-success'}`}>{row.avihit.remaining}</td>
                  <td>{row.supervisor.target}</td>
                  <td>{row.supervisor.entry}</td>
                  <td className="text-success fw-medium">{row.supervisor.verified}</td>
                  <td className={`fw-bold ${row.supervisor.remaining > 0 ? 'text-danger' : 'text-success'}`}>{row.supervisor.remaining}</td>
                </tr>
              ))}
            </tbody>
            <tfoot style={{ backgroundColor: '#0f172a' }} className="text-white">
              <tr className="fw-bold small">
                <td className="text-start ps-4 py-3">GRAND TOTAL</td>
                <td className="py-3">{totals.blo.target}</td>
                <td className="py-3">{totals.blo.entry}</td>
                <td className="py-3 text-success-subtle" style={{ color: '#6ee7b7' }}>{totals.blo.verified}</td>
                <td className="py-3" style={{ color: '#fcd34d' }}>{totals.blo.remaining}</td>
                <td className="py-3">{totals.avihit.target}</td>
                <td className="py-3">{totals.avihit.entry}</td>
                <td className="py-3" style={{ color: '#6ee7b7' }}>{totals.avihit.verified}</td>
                <td className="py-3" style={{ color: '#fcd34d' }}>{totals.avihit.remaining}</td>
                <td className="py-3">{totals.supervisor.target}</td>
                <td className="py-3">{totals.supervisor.entry}</td>
                <td className="py-3" style={{ color: '#6ee7b7' }}>{totals.supervisor.verified}</td>
                <td className="py-3" style={{ color: '#fcd34d' }}>{totals.supervisor.remaining}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
};

export default ConsolidatedReport;