import React, { useState, useEffect, useMemo } from 'react';
import { BLOAccount, User, UserType, Bank, BankBranch, Department, Designation, AccountCategory } from '../types';
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { useToast } from '../components/ToastContext';
import {
  AccountWithCategory,
  CATEGORY_LABELS,
  formatUnitCode,
  getAccountStatus,
  getDrivePreviewUrl,
  getDuplicateMatches,
  isAccountEntered,
  normalizeAccountNumber,
  openDocumentInNewTab
} from '../utils/accountHelpers';

interface VerificationProps {
  user: User;
  accounts: BLOAccount[];
  banks: Bank[];
  branches: BankBranch[];
  departments: Department[];
  designations: Designation[];
  duplicateAccountMap: Map<string, AccountWithCategory[]>;
  onVerify: (bloId: string, verified: 'yes' | 'no', type: AccountCategory) => Promise<boolean>;
  type: AccountCategory;
}

type VerificationStatusFilter = 'all' | 'pending' | 'verified' | 'duplicate';

const Verification: React.FC<VerificationProps> = ({
  user,
  accounts,
  banks,
  branches,
  designations,
  duplicateAccountMap,
  onVerify,
  type
}) => {
  const { showToast } = useToast();
  const [selectedBLO, setSelectedBLO] = useState<BLOAccount | null>(null);
  const [filterTehsil, setFilterTehsil] = useState('');
  const [filterAC, setFilterAC] = useState('');
  const [filterSearch, setFilterSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState<VerificationStatusFilter>('all');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<number | 'all'>(15);

  const isAdmin = user.User_Type === UserType.ADMIN;

  const getDesgName = (id: string) => {
    const desg = designations.find(d => String(d.Desg_ID).trim() === String(id).trim());
    return desg ? desg.Desg_Name : 'Officer';
  };

  const formatId = (val: string | number | undefined) => {
    if (val === undefined || val === null || val === '') return '000';
    return String(val).padStart(3, '0');
  };

  const filteredAccounts = useMemo(() => {
    let list = (user.User_Type === UserType.ADMIN
      ? accounts
      : accounts.filter(a => String(a.User_ID).trim() === String(user.User_ID).trim()))
      .filter(a => isAccountEntered(a));

    if (isAdmin) {
      if (filterTehsil) list = list.filter(a => a.Tehsil === filterTehsil);
      if (filterAC) list = list.filter(a => a.AC_Name === filterAC);
    }

    if (filterStatus !== 'all') {
      list = list.filter(a => {
        if (filterStatus === 'duplicate') {
          return getDuplicateMatches(duplicateAccountMap, a.Account_Number, type, a.BLO_ID).length > 0;
        }
        return getAccountStatus(a) === filterStatus;
      });
    }

    const rawQuery = filterSearch.trim().toLowerCase();
    if (rawQuery) {
      const partQuery = rawQuery.replace(/^[ps]-/i, '');
      list = list.filter(a => {
        const unitRaw = String(type === 'supervisor' ? (a.Sector_No || '') : (a.Part_No || '')).trim().toLowerCase();
        const unitPadded = formatId(unitRaw).toLowerCase();
        const name = String(a.BLO_Name || '').toLowerCase();
        const mobile = String(a.Mobile || '').toLowerCase();
        const accountNo = normalizeAccountNumber(a.Account_Number).toLowerCase();
        const ifsc = String(a.IFSC_Code || '').toLowerCase();

        return (
          unitRaw.includes(partQuery) ||
          unitPadded.includes(partQuery) ||
          name.includes(rawQuery) ||
          mobile.includes(rawQuery) ||
          accountNo.includes(rawQuery) ||
          ifsc.includes(rawQuery)
        );
      });
    }

    return list;
  }, [accounts, user, isAdmin, filterTehsil, filterAC, filterStatus, filterSearch, type, duplicateAccountMap]);

  const totalPages = pageSize === 'all' ? 1 : Math.max(1, Math.ceil(filteredAccounts.length / Number(pageSize)));
  const paginatedAccounts = useMemo(() => {
    if (pageSize === 'all') return filteredAccounts;
    const start = (currentPage - 1) * Number(pageSize);
    return filteredAccounts.slice(start, start + Number(pageSize));
  }, [filteredAccounts, currentPage, pageSize]);

  const uniqueTehsils = useMemo(() => Array.from(new Set(accounts.map(a => a.Tehsil).filter(Boolean))).sort(), [accounts]);
  const uniqueACs = useMemo(() => Array.from(new Set(accounts.map(a => a.AC_Name).filter(Boolean))).sort(), [accounts]);

  useEffect(() => {
    setCurrentPage(1);
  }, [filterTehsil, filterAC, filterStatus, filterSearch, pageSize, type]);

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const handleSelectBLO = (blo: BLOAccount) => {
    setSelectedBLO(blo);
    window.history.pushState(
      { view: 'portal', page: `verification-${type}`, detailId: blo.BLO_ID },
      '',
      `#verification-${type}/${blo.BLO_ID}`
    );
  };

  const handleCloseDetail = () => {
    setSelectedBLO(null);
    if (window.history.state?.detailId) {
      window.history.back();
    }
  };

  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      const histState = event.state;
      if (histState?.page === `verification-${type}` && histState?.detailId) {
        const match = accounts.find(a => String(a.BLO_ID) === String(histState.detailId));
        if (match) {
          setSelectedBLO(match);
          return;
        }
      }
      setSelectedBLO(null);
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [accounts, type]);

  const handleVerifyToggle = async (blo: BLOAccount) => {
    if (blo.Verified === 'yes' && !isAdmin) {
      showToast("Only administrators can un-verify.", "warning");
      return;
    }
    const nextState = blo.Verified === 'yes' ? 'no' : 'yes';
    const success = await onVerify(blo.BLO_ID, nextState, type);
    if (success && selectedBLO?.BLO_ID === blo.BLO_ID) {
      setSelectedBLO({ ...blo, Verified: nextState });
    }
  };

  const getExportData = () => {
    return filteredAccounts
      .filter(a => a.Verified === 'yes')
      .map(a => {
        const bank = banks.find(b => String(b.Bank_ID).trim() === String(a.Bank_ID).trim());
        return {
          Identifier: formatUnitCode(a, type),
          AC: a.AC_No,
          Name: a.BLO_Name,
          Bank: bank ? bank.Bank_Name : '---',
          IFSC: a.IFSC_Code,
          Account: normalizeAccountNumber(a.Account_Number),
          Status: 'Verified'
        };
      })
      .sort((a, b) => {
        const acA = Number(a.AC) || 0;
        const acB = Number(b.AC) || 0;
        if (acA !== acB) return acA - acB;
        return a.Identifier.localeCompare(b.Identifier);
      });
  };

  const handleExportExcel = () => {
    const data = getExportData();
    if (data.length === 0) {
      showToast("No verified accounts to export.", "warning");
      return;
    }
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Verified");
    XLSX.writeFile(wb, `${CATEGORY_LABELS[type]}_Verified.xlsx`);
    showToast(`Exported ${data.length} verified records to Excel.`, "success");
  };

  const handleExportPDF = () => {
    const data = getExportData();
    if (data.length === 0) {
      showToast("No verified accounts to export.", "warning");
      return;
    }

    const doc = new jsPDF();
    const tableColumn = Object.keys(data[0]);
    const tableRows = data.map(item => Object.values(item));

    const title = `${CATEGORY_LABELS[type]} Verified Bank Accounts Report`;
    const dateStr = `Generated on: ${new Date().toLocaleDateString()}`;

    doc.setFontSize(18);
    doc.text(title, 14, 15);
    doc.setFontSize(11);
    doc.text(dateStr, 14, 22);

    autoTable(doc, {
      head: [tableColumn],
      body: tableRows,
      startY: 28,
      theme: 'grid',
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [41, 128, 185], textColor: 255, fontStyle: 'bold' },
      margin: { bottom: 45 },
      didDrawPage: (dataArg) => {
        const pageSizeDoc = doc.internal.pageSize;
        const pageHeight = pageSizeDoc.height ? pageSizeDoc.height : pageSizeDoc.getHeight();
        const pageWidth = pageSizeDoc.width ? pageSizeDoc.width : pageSizeDoc.getWidth();

        const footerY = pageHeight - 35;
        doc.setDrawColor(200);
        doc.line(14, footerY, pageWidth - 14, footerY);

        doc.setFontSize(10);
        doc.setTextColor(0);
        doc.setFont("helvetica", "bold");
        doc.text(`Verifying Authority:`, 14, footerY + 10);

        doc.setFont("helvetica", "normal");
        doc.text(`${user.Officer_Name}`, 14, footerY + 18);
        doc.text(`${user.Designation}`, 14, footerY + 24);

        doc.setFontSize(9);
        doc.text(`Signature: __________________________`, 14, footerY + 30);

        const str = `Page ${dataArg.pageNumber}`;
        doc.setFontSize(8);
        doc.setTextColor(150);
        doc.text(str, pageWidth - 25, footerY + 10);
      }
    });

    doc.save(`${CATEGORY_LABELS[type]}_Verified_Accounts.pdf`);
    showToast(`Exported ${data.length} verified records to PDF.`, "success");
  };

  const renderDocumentViewer = (doc: string) => {
    if (!doc) return <div className="text-center text-muted p-5">No Document</div>;
    if (doc.includes('drive.google.com')) {
      const previewUrl = getDrivePreviewUrl(doc);
      return <iframe src={previewUrl} title="Passbook Audit Preview" className="w-100 h-100 rounded border-0"></iframe>;
    }
    if (doc.startsWith('data:image')) return <img src={doc} alt="Passbook" className="img-fluid m-auto" style={{ maxHeight: '95%' }} />;
    if (doc.startsWith('data:application/pdf')) return <iframe src={doc} title="Passbook Audit PDF" className="w-100 h-100 rounded border-0"></iframe>;
    return <div className="p-4 text-center">Format not viewable.</div>;
  };

  const selectedDuplicates = useMemo(() => {
    if (!selectedBLO) return [];
    return getDuplicateMatches(duplicateAccountMap, selectedBLO.Account_Number, type, selectedBLO.BLO_ID);
  }, [duplicateAccountMap, selectedBLO, type]);

  const hasActiveFilters = Boolean(filterTehsil || filterAC || filterSearch || filterStatus !== 'all');

  return (
    <div className="container-fluid px-0 py-1">
      <div className="row g-4">
        <div className={`col-12 col-lg-4 ${selectedBLO ? 'd-none d-lg-block' : ''}`}>
          <div className="d-flex flex-column gap-3 mb-3">
            <div className="d-flex justify-content-between align-items-center">
              <h3 className="fw-bold mb-0" style={{ letterSpacing: '-0.02em' }}>{CATEGORY_LABELS[type]} Audit</h3>
              <span className="badge bg-primary-subtle text-primary border border-primary-subtle rounded-pill px-3 py-1 fw-semibold tabular-nums">
                {filteredAccounts.length}
              </span>
            </div>
            <div className="card p-3">
              <div className="row g-2">
                {isAdmin && (
                  <>
                    <div className="col-6">
                      <select className="form-select form-select-sm" value={filterTehsil} onChange={e => setFilterTehsil(e.target.value)}>
                        <option value="">All Tehsils</option>
                        {uniqueTehsils.map(t => <option key={t} value={t}>{t}</option>)}
                      </select>
                    </div>
                    <div className="col-6">
                      <select className="form-select form-select-sm" value={filterAC} onChange={e => setFilterAC(e.target.value)}>
                        <option value="">All ACs</option>
                        {uniqueACs.map(ac => <option key={ac} value={ac}>{ac}</option>)}
                      </select>
                    </div>
                  </>
                )}
                <div className="col-12">
                  <select
                    className="form-select form-select-sm"
                    aria-label="Filter by status"
                    value={filterStatus}
                    onChange={e => setFilterStatus(e.target.value as VerificationStatusFilter)}
                  >
                    <option value="all">All Entered Accounts</option>
                    <option value="pending">Pending Verification</option>
                    <option value="verified">Verified</option>
                    <option value="duplicate">Duplicate A/C Only</option>
                  </select>
                </div>
                <div className="col-12 d-flex gap-2">
                  <div className="input-group input-group-sm">
                    <span className="input-group-text bg-light border-end-0 text-muted"><i className="bi bi-search"></i></span>
                    <input
                      type="text"
                      className="form-control border-start-0 ps-1"
                      placeholder={`${type === 'supervisor' ? 'Sector' : 'Part'} No, Name, Mobile, A/C, IFSC...`}
                      value={filterSearch}
                      onChange={e => setFilterSearch(e.target.value)}
                    />
                  </div>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      className="btn btn-outline-secondary btn-sm fw-semibold"
                      onClick={() => {
                        setFilterTehsil('');
                        setFilterAC('');
                        setFilterStatus('all');
                        setFilterSearch('');
                      }}
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
            </div>
            <div className="d-flex gap-2">
              <button onClick={handleExportExcel} className="btn btn-outline-success btn-sm flex-grow-1 fw-semibold">
                <i className="bi bi-file-earmark-excel me-1"></i>Export Excel
              </button>
              <button onClick={handleExportPDF} className="btn btn-outline-danger btn-sm flex-grow-1 fw-semibold">
                <i className="bi bi-file-earmark-pdf me-1"></i>Export PDF
              </button>
            </div>
          </div>

          <div className="card overflow-hidden">
            <div className="list-group list-group-flush" style={{ maxHeight: '54vh', overflowY: 'auto' }}>
              {paginatedAccounts.map(blo => {
                const dupCount = getDuplicateMatches(duplicateAccountMap, blo.Account_Number, type, blo.BLO_ID).length;
                const isSelected = selectedBLO?.BLO_ID === blo.BLO_ID;
                return (
                  <button
                    key={blo.BLO_ID}
                    onClick={() => handleSelectBLO(blo)}
                    className={`list-group-item list-group-item-action p-3 border-0 border-bottom text-start ${
                      isSelected ? 'bg-primary-subtle border-start border-primary border-3' : ''
                    }`}
                  >
                    <div className="d-flex justify-content-between align-items-start gap-2">
                      <div className="overflow-hidden">
                        <div className="fw-bold text-dark text-truncate">{blo.BLO_Name}</div>
                        <div className="extra-small text-muted mt-1 d-flex flex-wrap align-items-center gap-1">
                          <span className="badge bg-light text-dark border font-monospace">{formatUnitCode(blo, type)}</span>
                          <span>{blo.Tehsil}</span>
                        </div>
                        {dupCount > 0 && (
                          <div className="mt-1">
                            <span className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle" style={{ fontSize: '0.62rem' }}>
                              <i className="bi bi-exclamation-triangle-fill me-1"></i>Duplicate A/C ({dupCount})
                            </span>
                          </div>
                        )}
                      </div>
                      {blo.Verified === 'yes' ? (
                        <i className="bi bi-patch-check-fill text-success fs-5 flex-shrink-0"></i>
                      ) : (
                        <span className="badge bg-warning-subtle text-warning-emphasis rounded-pill flex-shrink-0" style={{ fontSize: '0.62rem' }}>Pending</span>
                      )}
                    </div>
                  </button>
                );
              })}
              {paginatedAccounts.length === 0 && (
                <div className="p-5 text-center text-muted small">
                  <i className="bi bi-inbox fs-2 d-block mb-2 opacity-50"></i>
                  No matching records found.
                </div>
              )}
            </div>
            <div className="card-footer bg-white border-top p-2 px-3 d-flex flex-wrap justify-content-between align-items-center gap-2">
              <div className="d-flex align-items-center gap-2">
                <span className="extra-small text-muted tabular-nums">Pg {currentPage}/{totalPages}</span>
                <select
                  className="form-select form-select-sm py-0 w-auto"
                  aria-label="Rows per page"
                  value={pageSize}
                  onChange={e => setPageSize(e.target.value === 'all' ? 'all' : Number(e.target.value))}
                >
                  <option value={10}>10</option>
                  <option value={15}>15</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value="all">All</option>
                </select>
              </div>
              <div className="btn-group btn-group-sm">
                <button className="btn btn-outline-secondary" disabled={currentPage <= 1} onClick={() => setCurrentPage(p => Math.max(1, p - 1))}>Prev</button>
                <button className="btn btn-outline-secondary" disabled={currentPage >= totalPages} onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}>Next</button>
              </div>
            </div>
          </div>
        </div>

        {selectedBLO ? (
          <div className="col-12 col-lg-8 animate-fade-in">
            <div className="card shadow-sm h-100 flex-column overflow-hidden bg-white">
              <div className="card-header panel-gradient-primary text-white p-3 d-flex flex-wrap justify-content-between align-items-center gap-2 border-0">
                <div className="d-flex align-items-center gap-2 overflow-hidden">
                  <button
                    type="button"
                    onClick={handleCloseDetail}
                    className="btn btn-sm bg-white bg-opacity-25 border-0 text-white rounded-circle d-lg-none d-flex align-items-center justify-content-center"
                    style={{ width: '32px', height: '32px' }}
                    aria-label="Back to list"
                  >
                    <i className="bi bi-arrow-left"></i>
                  </button>
                  <div className="overflow-hidden">
                    <div className="extra-small opacity-75 fw-semibold text-uppercase" style={{ letterSpacing: '0.04em' }}>
                      Audit Record • {formatUnitCode(selectedBLO, type)}
                    </div>
                    <h5 className="mb-0 fw-bold text-truncate">{selectedBLO.BLO_Name}</h5>
                  </div>
                </div>
                <div className="d-flex gap-2">
                  {selectedBLO.Account_Passbook_Doc && (
                    <button
                      type="button"
                      onClick={() => {
                        const opened = openDocumentInNewTab(selectedBLO.Account_Passbook_Doc);
                        if (!opened) showToast('Unable to open document in a new tab.', 'error');
                      }}
                      className="btn btn-sm btn-light fw-semibold"
                    >
                      <i className="bi bi-box-arrow-up-right me-1"></i>
                      Open
                    </button>
                  )}
                  <button onClick={handleCloseDetail} className="btn btn-sm btn-outline-light d-none d-lg-inline-block">Close</button>
                </div>
              </div>
              <div className="row g-0 flex-grow-1">
                <div className="col-md-7 bg-light d-flex flex-column border-end" style={{ minHeight: '500px' }}>
                  {renderDocumentViewer(selectedBLO.Account_Passbook_Doc)}
                </div>
                <div className="col-md-5 p-4 bg-white d-flex flex-column">
                  {selectedDuplicates.length > 0 && (
                    <div className="alert alert-warning py-2 px-3 small mb-3 rounded-3">
                      <div className="fw-bold mb-1">
                        <i className="bi bi-exclamation-triangle-fill me-1"></i>
                        Duplicate Account ({selectedDuplicates.length} match{selectedDuplicates.length === 1 ? '' : 'es'})
                      </div>
                      <ul className="mb-0 ps-3">
                        {selectedDuplicates.slice(0, 4).map(dup => (
                          <li key={`${dup.category}-${dup.account.BLO_ID}`}>
                            {CATEGORY_LABELS[dup.category]}: {dup.account.BLO_Name} ({formatUnitCode(dup.account, dup.category)})
                          </li>
                        ))}
                        {selectedDuplicates.length > 4 && <li>+{selectedDuplicates.length - 4} more</li>}
                      </ul>
                    </div>
                  )}
                  <div className="mb-3">
                    <div className="p-3 rounded-4 border bg-light-subtle mb-3">
                      <div className="extra-small text-muted fw-bold text-uppercase mb-1" style={{ letterSpacing: '0.05em' }}>
                        {banks.find(b => String(b.Bank_ID).trim() === String(selectedBLO.Bank_ID).trim())?.Bank_Name || 'Bank Account'}
                      </div>
                      <div className="fs-4 fw-bold text-dark font-monospace lh-sm text-break">
                        {normalizeAccountNumber(selectedBLO.Account_Number)}
                      </div>
                    </div>
                    <div className="p-3 rounded-4 border bg-light-subtle">
                      <div className="extra-small text-muted fw-bold text-uppercase mb-1" style={{ letterSpacing: '0.05em' }}>
                        {branches.find(br => String(br.Branch_ID).trim() === String(selectedBLO.Branch_ID).trim())?.Branch_Name || 'Branch IFSC'}
                      </div>
                      <div className="fs-5 fw-bold text-primary font-monospace lh-sm">{selectedBLO.IFSC_Code}</div>
                    </div>
                  </div>
                  <div className="rounded-4 border p-3 mb-4 bg-white small">
                    <div className="d-flex justify-content-between py-1 border-bottom">
                      <span className="text-muted">Designation</span>
                      <span className="fw-semibold text-end">{getDesgName(selectedBLO.Desg_ID)}</span>
                    </div>
                    <div className="d-flex justify-content-between py-1 border-bottom">
                      <span className="text-muted">Tehsil</span>
                      <span className="fw-semibold">{selectedBLO.Tehsil}</span>
                    </div>
                    <div className="d-flex justify-content-between py-1 border-bottom">
                      <span className="text-muted">{type === 'supervisor' ? 'Sector' : 'Part'}</span>
                      <span className="fw-semibold font-monospace">{type === 'supervisor' ? formatId(selectedBLO.Sector_No) : formatId(selectedBLO.Part_No)}</span>
                    </div>
                    <div className="d-flex justify-content-between pt-1">
                      <span className="text-muted">Mobile</span>
                      <span className="fw-semibold font-monospace">{selectedBLO.Mobile}</span>
                    </div>
                  </div>
                  <button
                    onClick={() => handleVerifyToggle(selectedBLO)}
                    className={`btn ${selectedBLO.Verified === 'yes' ? 'btn-outline-danger' : 'btn-success'} py-3 mt-auto fw-bold shadow-sm`}
                  >
                    <i className={`bi bi-${selectedBLO.Verified === 'yes' ? 'x-circle' : 'patch-check-fill'} me-2`}></i>
                    {selectedBLO.Verified === 'yes' ? 'REVOKE VERIFICATION' : 'VERIFY ACCOUNT'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="col-lg-8 d-none d-lg-flex">
            <div className="card w-100 d-flex align-items-center justify-content-center p-5 text-center" style={{ minHeight: '460px', borderStyle: 'dashed', backgroundColor: '#f8fafc' }}>
              <div className="rounded-circle bg-primary-subtle text-primary d-inline-flex align-items-center justify-content-center mb-3" style={{ width: '72px', height: '72px' }}>
                <i className="bi bi-shield-check fs-1"></i>
              </div>
              <h5 className="fw-bold text-dark mb-1">Select a Record to Audit</h5>
              <p className="text-muted small mb-0" style={{ maxWidth: '320px' }}>
                Choose an officer from the list on the left to inspect their passbook document and verify their bank details.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default Verification;