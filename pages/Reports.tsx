import React, { useMemo } from 'react';
import { BLOAccount, Bank, BankBranch, User, UserType, AccountCategory } from '../types';
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { useToast } from '../components/ToastContext';
import { CATEGORY_LABELS, formatUnitCode, getAccountStatus, normalizeAccountNumber } from '../utils/accountHelpers';

interface ReportsProps {
  user: User;
  accounts: BLOAccount[];
  bloAccounts?: BLOAccount[];
  avihitAccounts?: BLOAccount[];
  supervisorAccounts?: BLOAccount[];
  banks?: Bank[];
  branches?: BankBranch[];
  users: User[];
  type: AccountCategory;
}

const Reports: React.FC<ReportsProps> = ({
  user,
  accounts,
  banks = [],
  branches = [],
  users,
  type
}) => {
  const { showToast } = useToast();
  const isAdmin = user.User_Type === UserType.ADMIN;

  const displayedAccounts = useMemo(() => {
    return isAdmin
      ? accounts
      : accounts.filter(a => String(a.User_ID).trim() === String(user.User_ID).trim());
  }, [accounts, isAdmin, user.User_ID]);

  const { globalTotal, globalNotEntered, globalPending, globalVerified, globalEntered } = useMemo(() => {
    let ne = 0;
    let pv = 0;
    let v = 0;
    displayedAccounts.forEach(a => {
      const s = getAccountStatus(a);
      if (s === 'verified') v++;
      else if (s === 'pending') pv++;
      else ne++;
    });
    return {
      globalTotal: displayedAccounts.length,
      globalNotEntered: ne,
      globalPending: pv,
      globalVerified: v,
      globalEntered: pv + v
    };
  }, [displayedAccounts]);

  const globalEntryPct = globalTotal > 0 ? Math.round((globalEntered / globalTotal) * 100) : 0;
  const globalVerifyPct = globalTotal > 0 ? Math.round((globalVerified / globalTotal) * 100) : 0;

  const userBreakdown = useMemo(() => {
    if (!isAdmin) return [];
    return users
      .map(u => {
        const userAccounts = accounts.filter(a => String(a.User_ID).trim() === String(u.User_ID).trim());
        const total = userAccounts.length;
        const verified = userAccounts.filter(a => getAccountStatus(a) === 'verified').length;
        const pending = userAccounts.filter(a => getAccountStatus(a) === 'pending').length;
        const entered = verified + pending;
        const notEntered = total - entered;
        const tehsilName = userAccounts.length > 0 ? userAccounts[0].Tehsil : 'N/A';

        return {
          userId: u.User_ID,
          officerName: u.Officer_Name,
          tehsil: tehsilName,
          total,
          entered,
          notEntered,
          pending,
          verified,
          entryProgress: total > 0 ? Math.round((entered / total) * 100) : 0,
          verifyProgress: total > 0 ? Math.round((verified / total) * 100) : 0
        };
      })
      .filter(u => u.total > 0);
  }, [isAdmin, users, accounts]);

  const getAccountRows = () => {
    return displayedAccounts.map(a => {
      const bank = banks.find(b => String(b.Bank_ID).trim() === String(a.Bank_ID).trim());
      const branch = branches.find(br => String(br.Branch_ID).trim() === String(a.Branch_ID).trim());
      const status = getAccountStatus(a);
      const statusLabel = status === 'verified' ? 'Verified' : status === 'pending' ? 'Pending Verification' : 'Not Entered';
      return {
        [type === 'supervisor' ? 'Sector' : 'Part']: formatUnitCode(a, type),
        'AC No': a.AC_No,
        'AC Name': a.AC_Name,
        Tehsil: a.Tehsil,
        'Officer Name': a.BLO_Name,
        Mobile: a.Mobile,
        Bank: bank ? bank.Bank_Name : '',
        Branch: branch ? branch.Branch_Name : '',
        IFSC: a.IFSC_Code || '',
        'Account Number': normalizeAccountNumber(a.Account_Number),
        Status: statusLabel
      };
    });
  };

  const handleExportExcel = () => {
    if (displayedAccounts.length === 0) {
      showToast('No records available to export.', 'warning');
      return;
    }

    const wb = XLSX.utils.book_new();
    const summaryRows = [
      { Metric: 'Category', Value: CATEGORY_LABELS[type] },
      { Metric: 'Total Records', Value: globalTotal },
      { Metric: 'Entries Done', Value: `${globalEntered} (${globalEntryPct}%)` },
      { Metric: 'Not Entered', Value: globalNotEntered },
      { Metric: 'Pending Verification', Value: globalPending },
      { Metric: 'Verified', Value: `${globalVerified} (${globalVerifyPct}%)` },
      { Metric: 'Exported On', Value: new Date().toLocaleString() }
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Summary');

    if (isAdmin && userBreakdown.length > 0) {
      const officerRows = userBreakdown.map(item => ({
        Tehsil: item.tehsil,
        Officer: item.officerName,
        Total: item.total,
        Entered: item.entered,
        'Not Entered': item.notEntered,
        'Pending Verification': item.pending,
        Verified: item.verified,
        'Entry %': `${item.entryProgress}%`,
        'Verify %': `${item.verifyProgress}%`
      }));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(officerRows), 'Officer Breakdown');
    }

    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(getAccountRows()), 'Accounts');
    XLSX.writeFile(wb, `${CATEGORY_LABELS[type]}_Report.xlsx`);
    showToast(`${CATEGORY_LABELS[type]} report exported to Excel.`, 'success');
  };

  const handleExportPDF = () => {
    if (displayedAccounts.length === 0) {
      showToast('No records available to export.', 'warning');
      return;
    }

    const doc = new jsPDF({ orientation: isAdmin && userBreakdown.length > 0 ? 'portrait' : 'landscape' });
    doc.setFontSize(16);
    doc.text(`${CATEGORY_LABELS[type]} Account Status Report`, 14, 15);
    doc.setFontSize(10);
    doc.text(
      `Generated on: ${new Date().toLocaleDateString()}   |   Total: ${globalTotal}   |   Entered: ${globalEntered} (${globalEntryPct}%)   |   Pending: ${globalPending}   |   Verified: ${globalVerified} (${globalVerifyPct}%)`,
      14,
      22
    );

    if (isAdmin && userBreakdown.length > 0) {
      autoTable(doc, {
        head: [['Tehsil', 'Officer', 'Total', 'Entered', 'Not Entered', 'Pending', 'Verified', 'Entry %', 'Verify %']],
        body: userBreakdown.map(item => [
          item.tehsil,
          item.officerName,
          item.total,
          item.entered,
          item.notEntered,
          item.pending,
          item.verified,
          `${item.entryProgress}%`,
          `${item.verifyProgress}%`
        ]),
        startY: 28,
        theme: 'grid',
        styles: { fontSize: 8, cellPadding: 2 },
        headStyles: { fillColor: [13, 110, 253], textColor: 255 }
      });
    } else {
      const rows = getAccountRows();
      const unitKey = type === 'supervisor' ? 'Sector' : 'Part';
      autoTable(doc, {
        head: [[unitKey, 'AC', 'Officer Name', 'Mobile', 'Bank', 'IFSC', 'Account Number', 'Status']],
        body: rows.map(r => [
          r[unitKey],
          r['AC No'],
          r['Officer Name'],
          r.Mobile,
          r.Bank,
          r.IFSC,
          r['Account Number'],
          r.Status
        ]),
        startY: 28,
        theme: 'grid',
        styles: { fontSize: 8, cellPadding: 2 },
        headStyles: { fillColor: [13, 110, 253], textColor: 255 }
      });
    }

    doc.save(`${CATEGORY_LABELS[type]}_Report.pdf`);
    showToast(`${CATEGORY_LABELS[type]} report exported to PDF.`, 'success');
  };

  return (
    <div className="container-fluid px-0 py-1 pb-5">
      <div className="card p-4 mb-4 d-flex flex-column flex-md-row justify-content-between align-items-md-center gap-3">
        <div>
          <h3 className="fw-bold mb-1" style={{ letterSpacing: '-0.02em' }}>{CATEGORY_LABELS[type]} Report</h3>
          <p className="text-muted small mb-0">Milestones for {CATEGORY_LABELS[type]} data entries and verifications.</p>
        </div>
        <div className="d-flex gap-2">
          <button type="button" onClick={handleExportExcel} className="btn btn-outline-success btn-sm px-3 py-2 fw-semibold">
            <i className="bi bi-file-earmark-excel me-1"></i>Export Excel
          </button>
          <button type="button" onClick={handleExportPDF} className="btn btn-outline-danger btn-sm px-3 py-2 fw-semibold">
            <i className="bi bi-file-earmark-pdf me-1"></i>Export PDF
          </button>
        </div>
      </div>

      <div className="row g-3 mb-4">
        <div className="col-6 col-xl-3">
          <div className="card p-4 h-100">
            <div className="d-flex justify-content-between align-items-start mb-2">
              <span className="text-muted text-uppercase fw-bold" style={{ fontSize: '0.68rem', letterSpacing: '0.06em' }}>
                Total {type === 'supervisor' ? 'Sectors' : 'Parts'}
              </span>
              <span className="bg-primary-subtle text-primary rounded-3 d-inline-flex align-items-center justify-content-center" style={{ width: '36px', height: '36px' }}>
                <i className="bi bi-people-fill"></i>
              </span>
            </div>
            <div className="fw-bold fs-2 text-dark tabular-nums">{globalTotal}</div>
          </div>
        </div>
        <div className="col-6 col-xl-3">
          <div className="card p-4 h-100">
            <div className="d-flex justify-content-between align-items-start mb-2">
              <span className="text-muted text-uppercase fw-bold" style={{ fontSize: '0.68rem', letterSpacing: '0.06em' }}>
                Not Entered
              </span>
              <span className="bg-danger-subtle text-danger rounded-3 d-inline-flex align-items-center justify-content-center" style={{ width: '36px', height: '36px' }}>
                <i className="bi bi-exclamation-circle-fill"></i>
              </span>
            </div>
            <div className="fw-bold fs-2 text-dark tabular-nums">{globalNotEntered}</div>
          </div>
        </div>
        <div className="col-6 col-xl-3">
          <div className="card p-4 h-100">
            <div className="d-flex justify-content-between align-items-start mb-2">
              <span className="text-muted text-uppercase fw-bold" style={{ fontSize: '0.68rem', letterSpacing: '0.06em' }}>
                Entries Done
              </span>
              <span className="bg-info-subtle text-info-emphasis rounded-3 d-inline-flex align-items-center justify-content-center" style={{ width: '36px', height: '36px' }}>
                <i className="bi bi-pencil-fill"></i>
              </span>
            </div>
            <div className="d-flex align-items-baseline gap-2">
              <span className="fw-bold fs-2 text-dark tabular-nums">{globalEntered}</span>
              <span className="badge bg-info-subtle text-info-emphasis rounded-pill tabular-nums">{globalEntryPct}%</span>
            </div>
          </div>
        </div>
        <div className="col-6 col-xl-3">
          <div className="card p-4 h-100">
            <div className="d-flex justify-content-between align-items-start mb-2">
              <span className="text-muted text-uppercase fw-bold" style={{ fontSize: '0.68rem', letterSpacing: '0.06em' }}>
                Verified
              </span>
              <span className="bg-success-subtle text-success rounded-3 d-inline-flex align-items-center justify-content-center" style={{ width: '36px', height: '36px' }}>
                <i className="bi bi-patch-check-fill"></i>
              </span>
            </div>
            <div className="d-flex align-items-baseline gap-2">
              <span className="fw-bold fs-2 text-dark tabular-nums">{globalVerified}</span>
              <span className="badge bg-success-subtle text-success rounded-pill tabular-nums">{globalVerifyPct}%</span>
            </div>
          </div>
        </div>
      </div>

      {isAdmin && (
        <div className="card overflow-hidden">
          <div className="card-header bg-white border-bottom py-3 px-4">
            <h6 className="mb-0 fw-bold text-dark">Officer Performance Breakdown</h6>
            <div className="extra-small text-muted">Entry and verification completion by Tehsil officer</div>
          </div>
          <div className="table-responsive">
            <table className="table modern-table align-middle mb-0">
              <thead>
                <tr>
                  <th className="ps-4">Tehsil</th>
                  <th>Officer</th>
                  <th className="text-center">Total</th>
                  <th style={{ minWidth: '170px' }}>Entry Status</th>
                  <th className="pe-4" style={{ minWidth: '170px' }}>Verify Status</th>
                </tr>
              </thead>
              <tbody>
                {userBreakdown.map(item => (
                  <tr key={item.userId}>
                    <td className="ps-4">
                      <span className="badge bg-light text-dark border px-2 py-1">{item.tehsil}</span>
                    </td>
                    <td>
                      <div className="fw-semibold text-dark">{item.officerName}</div>
                    </td>
                    <td className="text-center fw-bold tabular-nums">{item.total}</td>
                    <td>
                      <div className="progress rounded-pill bg-secondary bg-opacity-10 mb-1" style={{ height: '7px' }}>
                        <div className="progress-bar rounded-pill bg-primary" style={{ width: `${item.entryProgress}%` }}></div>
                      </div>
                      <div className="d-flex justify-content-between align-items-center tabular-nums">
                        <small className="fw-semibold text-primary">{item.entryProgress}%</small>
                        <small className="extra-small text-muted">{item.entered} / {item.total}</small>
                      </div>
                    </td>
                    <td className="pe-4">
                      <div className="progress rounded-pill bg-secondary bg-opacity-10 mb-1" style={{ height: '7px' }}>
                        <div className="progress-bar rounded-pill bg-success" style={{ width: `${item.verifyProgress}%` }}></div>
                      </div>
                      <div className="d-flex justify-content-between align-items-center tabular-nums">
                        <small className="fw-semibold text-success">{item.verifyProgress}%</small>
                        <small className="extra-small text-muted">{item.verified} / {item.total}</small>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export default Reports;