import React, { useState, useEffect, useRef, useMemo } from 'react';
import { BLOAccount, User, UserType, Bank, BankBranch, Department, Designation, AccountCategory } from '../types';
import { searchIFSC } from '../services/ifscService';
import { readAndCompressPassbookFile } from '../services/dataService';
import { useToast } from '../components/ToastContext';
import {
  AccountWithCategory,
  CATEGORY_LABELS,
  formatUnitCode,
  getAccountStatus,
  getDrivePreviewUrl,
  getDuplicateMatches,
  normalizeAccountNumber,
  openDocumentInNewTab
} from '../utils/accountHelpers';

interface AccountEntryProps {
  user: User;
  accounts: BLOAccount[];
  banks: Bank[];
  branches: BankBranch[];
  departments: Department[];
  designations: Designation[];
  duplicateAccountMap: Map<string, AccountWithCategory[]>;
  onUpdate: (updated: BLOAccount, type: AccountCategory, newBank?: Bank, newBranch?: BankBranch) => Promise<boolean>;
  type: AccountCategory;
}

type StatusFilter = 'all' | 'not_entered' | 'pending' | 'verified' | 'duplicate';

const MAX_FILE_SIZE = 4 * 1024 * 1024; // 4MB

const AccountEntry: React.FC<AccountEntryProps> = ({
  user,
  accounts,
  banks,
  branches,
  departments,
  designations,
  duplicateAccountMap,
  onUpdate,
  type
}) => {
  const { showToast } = useToast();
  const [selectedBLO, setSelectedBLO] = useState<BLOAccount | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [editForm, setEditForm] = useState<BLOAccount | null>(null);
  const [confirmAccountNumber, setConfirmAccountNumber] = useState('');

  const [filterTehsil, setFilterTehsil] = useState('');
  const [filterAC, setFilterAC] = useState('');
  const [filterSearch, setFilterSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState<StatusFilter>('all');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<number | 'all'>(15);

  const [searchFeedback, setSearchFeedback] = useState<{ type: 'success' | 'error' | 'info' | 'none'; message: string }>({ type: 'none', message: '' });
  const [stagedBank, setStagedBank] = useState<Bank | null>(null);
  const [stagedBranch, setStagedBranch] = useState<BankBranch | null>(null);

  const lastSearchedRef = useRef<string>('');
  const isAdmin = user.User_Type === UserType.ADMIN;

  const formatId = (val: string | number | undefined) => {
    if (val === undefined || val === null || val === '') return '000';
    return String(val).padStart(3, '0');
  };

  const uniqueTehsils = useMemo(() => Array.from(new Set(accounts.map(a => a.Tehsil).filter(Boolean))).sort(), [accounts]);
  const uniqueACs = useMemo(() => Array.from(new Set(accounts.map(a => a.AC_Name).filter(Boolean))).sort(), [accounts]);

  const filteredAccounts = useMemo(() => {
    let list = user.User_Type === UserType.ADMIN
      ? accounts
      : accounts.filter(a => String(a.User_ID).trim() === String(user.User_ID).trim());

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

  useEffect(() => {
    setCurrentPage(1);
  }, [filterTehsil, filterAC, filterStatus, filterSearch, pageSize, type]);

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const getEntityLabel = (obj: any, preferredKeys: string[]): string => {
    if (!obj) return '---';
    for (const key of preferredKeys) {
      if (obj[key] !== undefined && obj[key] !== null && String(obj[key]).trim() !== '') {
        return String(obj[key]).trim();
      }
    }
    return 'Unknown';
  };

  const getDesgName = (id: any) => {
    const desg = designations.find(d => String(d.Desg_ID).trim() === String(id).trim());
    return getEntityLabel(desg, ['Desg_Name', 'Designation', 'Name']);
  };

  const openEditorState = (blo: BLOAccount) => {
    const normalizedGender = (blo.Gender === 'Male' || blo.Gender === 'Female' || blo.Gender === 'Other')
      ? blo.Gender
      : 'Male';

    const cleanAcct = normalizeAccountNumber(blo.Account_Number);

    setSelectedBLO(blo);
    setEditForm({
      ...blo,
      Gender: normalizedGender,
      BLO_Name: blo.BLO_Name || '',
      Account_Number: cleanAcct
    });
    setConfirmAccountNumber(cleanAcct);

    setSearchFeedback({ type: 'none', message: '' });
    setStagedBank(null);
    setStagedBranch(null);
    lastSearchedRef.current = blo.IFSC_Code || '';
  };

  const handleEdit = (blo: BLOAccount) => {
    openEditorState(blo);
    window.history.pushState(
      { view: 'portal', page: `entry-${type}`, detailId: blo.BLO_ID },
      '',
      `#entry-${type}/${blo.BLO_ID}`
    );
  };

  const closeEditor = () => {
    setSelectedBLO(null);
    setEditForm(null);
    setConfirmAccountNumber('');
    if (window.history.state?.detailId) {
      window.history.back();
    }
  };

  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      const histState = event.state;
      if (histState?.page === `entry-${type}` && histState?.detailId) {
        const match = accounts.find(a => String(a.BLO_ID) === String(histState.detailId));
        if (match) {
          openEditorState(match);
          return;
        }
      }
      setSelectedBLO(null);
      setEditForm(null);
      setConfirmAccountNumber('');
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [accounts, type]);

  const triggerIFSCSearch = async (ifscCode: string) => {
    if (!ifscCode || ifscCode.length !== 11) {
      setSearchFeedback({ type: 'error', message: 'Please enter a valid 11-digit IFSC code.' });
      return;
    }

    setIsSearching(true);
    setSearchFeedback({ type: 'none', message: '' });
    setStagedBank(null);
    setStagedBranch(null);
    lastSearchedRef.current = ifscCode;

    const localBranch = branches.find(br => String(br.IFSC_Code).toUpperCase() === ifscCode.toUpperCase());
    if (localBranch) {
      setEditForm(prev => prev ? ({
        ...prev,
        Bank_ID: localBranch.Bank_ID,
        Branch_ID: localBranch.Branch_ID
      }) : null);
      setStagedBranch(localBranch);
      setSearchFeedback({ type: 'success', message: 'Bank details found in current directory.' });
      setIsSearching(false);
      return;
    }

    try {
      const result = await searchIFSC(ifscCode);
      if (result) {
        const normalizedBankName = result.bankName.trim().toUpperCase();
        const bank = banks.find(b => String(b.Bank_Name).toUpperCase() === normalizedBankName);

        let targetBankId = '';
        let newBankObj: Bank | null = null;

        if (bank) {
          targetBankId = bank.Bank_ID;
        } else {
          const bankNums = banks.map(b => {
            const m = b.Bank_ID.match(/\d+/);
            return m ? parseInt(m[0]) : 0;
          });
          const nextBankNum = bankNums.length > 0 ? Math.max(...bankNums) + 1 : 1;
          targetBankId = `B_${nextBankNum}`;

          newBankObj = {
            Bank_ID: targetBankId,
            Bank_Name: result.bankName.toUpperCase(),
            T_STMP_ADD: new Date().toISOString(),
            T_STMP_UPD: new Date().toISOString()
          };
        }

        const branchNums = branches.map(br => {
          const m = br.Branch_ID.match(/\d+/);
          return m ? parseInt(m[0]) : 0;
        });
        const nextBranchNum = branchNums.length > 0 ? Math.max(...branchNums) + 1 : 1;
        const targetBranchId = `BR_${nextBranchNum}`;

        const newBranchObj: BankBranch = {
          Branch_ID: targetBranchId,
          Branch_Name: result.branchName.toUpperCase(),
          IFSC_Code: result.ifsc.toUpperCase(),
          Bank_ID: targetBankId,
          T_STMP_ADD: new Date().toISOString(),
          T_STMP_UPD: new Date().toISOString()
        };

        setEditForm(prev => prev ? ({
          ...prev,
          IFSC_Code: result.ifsc.toUpperCase(),
          Bank_ID: targetBankId,
          Branch_ID: targetBranchId
        }) : null);

        if (newBankObj) setStagedBank(newBankObj);
        setStagedBranch(newBranchObj);

        setSearchFeedback({
          type: 'info',
          message: `Discovered new details! Bank: ${result.bankName}, Branch: ${result.branchName}.`
        });
      } else {
        setSearchFeedback({ type: 'error', message: 'Could not find bank details for this IFSC code.' });
      }
    } catch {
      setSearchFeedback({ type: 'error', message: 'Search failed.' });
    } finally {
      setIsSearching(false);
    }
  };

  useEffect(() => {
    if (editForm && String(editForm.IFSC_Code).length === 11 && String(editForm.IFSC_Code) !== lastSearchedRef.current) {
      triggerIFSCSearch(editForm.IFSC_Code);
    }
  }, [editForm?.IFSC_Code]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && editForm) {
      try {
        const compressedDataUrl = await readAndCompressPassbookFile(file, MAX_FILE_SIZE);
        setEditForm(prev => prev ? { ...prev, Account_Passbook_Doc: compressedDataUrl } : null);
        showToast('Passbook file attached and ready to save.', 'info', 2500);
      } catch (err: any) {
        showToast(err?.message || "Failed to process selected file.", 'error', 6000);
        e.target.value = '';
      }
    }
  };

  const handleDeptChange = (deptId: string) => {
    if (editForm) {
      setEditForm({
        ...editForm,
        Dept_ID: String(deptId).trim(),
        Desg_ID: ''
      });
    }
  };

  const accountNumbersMatch = editForm
    ? normalizeAccountNumber(editForm.Account_Number) === normalizeAccountNumber(confirmAccountNumber)
    : false;

  const formDuplicates = useMemo(() => {
    if (!editForm) return [];
    return getDuplicateMatches(duplicateAccountMap, editForm.Account_Number, type, editForm.BLO_ID);
  }, [duplicateAccountMap, editForm?.Account_Number, editForm?.BLO_ID, type]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editForm) return;

    if (!editForm.Account_Number || !editForm.IFSC_Code || !editForm.Account_Passbook_Doc) {
      showToast("Account Number, IFSC Code, and Passbook Document are mandatory.", "warning");
      return;
    }

    if (!accountNumbersMatch) {
      showToast("Account Number and Re-entered Account Number do not match.", "error");
      return;
    }

    if (formDuplicates.length > 0) {
      showToast(
        `Warning: This account number is already used by ${formDuplicates.length} other record(s).`,
        "warning",
        5000
      );
    }

    const success = await onUpdate(editForm, type, stagedBank || undefined, stagedBranch || undefined);
    if (success) {
      closeEditor();
    }
  };

  const renderPreview = (doc: string) => {
    if (!doc) return null;
    if (doc.includes('drive.google.com')) {
      const previewUrl = getDrivePreviewUrl(doc);
      return <iframe src={previewUrl} title="Passbook Preview" className="w-100 rounded border-0 shadow-sm" style={{ height: '500px' }}></iframe>;
    }
    if (doc.startsWith('data:application/pdf')) return <iframe src={doc} title="Passbook PDF" className="w-100 rounded border-0" style={{ height: '500px' }}></iframe>;
    if (doc.startsWith('data:image')) return <img src={doc} alt="Passbook" className="img-fluid" style={{ maxHeight: '500px' }} />;
    return <div className="alert alert-secondary text-center mb-0">Format not instantly viewable.</div>;
  };

  if (selectedBLO && editForm) {
    const isLocked = editForm.Verified === 'yes' && user.User_Type !== UserType.ADMIN;
    const currentBank = banks.find(b => String(b.Bank_ID).trim() === String(editForm.Bank_ID).trim()) || stagedBank;
    const currentBranch = branches.find(br => String(br.Branch_ID).trim() === String(editForm.Branch_ID).trim()) || stagedBranch;
    const availableDesignations = designations.filter(d =>
      editForm.Dept_ID &&
      String(d.Dept_ID).trim() === String(editForm.Dept_ID).trim()
    );

    const hasAccountMismatch = Boolean(editForm.Account_Number || confirmAccountNumber) && !accountNumbersMatch;

    return (
      <div className="container-fluid px-0 py-1 animate-fade-in">
        <div className="card shadow-sm overflow-hidden">
          <div className="card-header panel-gradient-primary text-white p-3 p-sm-4 d-flex justify-content-between align-items-center gap-2 border-0">
            <div className="d-flex align-items-center gap-3 overflow-hidden">
              <button
                type="button"
                onClick={closeEditor}
                className="btn btn-sm btn-light bg-white bg-opacity-25 border-0 text-white rounded-circle d-flex align-items-center justify-content-center flex-shrink-0"
                style={{ width: '36px', height: '36px' }}
                aria-label="Back to list"
              >
                <i className="bi bi-arrow-left fs-5"></i>
              </button>
              <div className="overflow-hidden">
                <div className="extra-small opacity-75 text-uppercase fw-semibold" style={{ letterSpacing: '0.05em' }}>
                  {CATEGORY_LABELS[type]} Account • {formatUnitCode(selectedBLO, type)}
                </div>
                <h5 className="mb-0 fw-bold text-truncate">{selectedBLO.BLO_Name}</h5>
              </div>
            </div>
            <span className={`badge rounded-pill px-3 py-2 flex-shrink-0 ${isLocked ? 'bg-light text-success' : 'bg-white bg-opacity-25 text-white'}`}>
              <span className={`status-dot ${isLocked ? 'bg-success' : 'bg-warning'}`}></span>
              {editForm.Verified === 'yes' ? 'Verified' : 'Pending'}
            </span>
          </div>
          <div className="card-body p-3 p-sm-4 bg-light-subtle">
            <form onSubmit={handleSubmit}>
              {isLocked && (
                <div className="alert alert-warning mb-4 shadow-sm border-0 d-flex align-items-center">
                  <i className="bi bi-lock-fill fs-4 me-3"></i>
                  <div>This record is <strong>Verified</strong>. Changes are restricted.</div>
                </div>
              )}

              <div className="card border-0 shadow-sm mb-4 bg-light">
                <div className="card-body p-4">
                  <h6 className="text-secondary fw-bold text-uppercase small mb-4 d-flex align-items-center">
                    <i className="bi bi-geo-alt-fill me-2"></i>
                    Administrative Details (View Only)
                  </h6>
                  <div className="row g-3">
                    <div className="col-md-2">
                      <label className="form-label extra-small fw-bold text-muted">AC No.</label>
                      <input type="text" readOnly disabled className="form-control form-control-sm bg-white-50 border-0" value={editForm.AC_No} />
                    </div>
                    <div className="col-md-4">
                      <label className="form-label extra-small fw-bold text-muted">AC Name</label>
                      <input type="text" readOnly disabled className="form-control form-control-sm bg-white-50 border-0" value={editForm.AC_Name} />
                    </div>
                    <div className="col-md-3">
                      <label className="form-label extra-small fw-bold text-muted">Tehsil</label>
                      <input type="text" readOnly disabled className="form-control form-control-sm bg-white-50 border-0" value={editForm.Tehsil} />
                    </div>

                    {type === 'supervisor' ? (
                      <div className="col-md-3">
                        <label className="form-label extra-small fw-bold text-muted">Sector No.</label>
                        <input type="text" readOnly disabled className="form-control form-control-sm bg-white-50 border-0" value={editForm.Sector_No || ''} />
                      </div>
                    ) : (
                      <>
                        <div className="col-md-3">
                          <label className="form-label extra-small fw-bold text-muted">Part No.</label>
                          <input type="text" readOnly disabled className="form-control form-control-sm bg-white-50 border-0" value={editForm.Part_No} />
                        </div>
                        <div className="col-md-6">
                          <label className="form-label extra-small fw-bold text-muted">Part Name (English)</label>
                          <input type="text" readOnly disabled className="form-control form-control-sm bg-white-50 border-0" value={editForm.Part_Name_EN} />
                        </div>
                        <div className="col-md-6">
                          <label className="form-label extra-small fw-bold text-muted">Part Name (Hindi)</label>
                          <input type="text" readOnly disabled className="form-control form-control-sm bg-white-50 border-0" value={editForm.Part_Name_HI} />
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="card border-0 shadow-sm mb-4">
                <div className="card-body p-4">
                  <h6 className="text-primary fw-bold text-uppercase small mb-4 d-flex align-items-center">
                    <i className="bi bi-person-badge-fill me-2"></i>
                    Personnel Details
                  </h6>
                  <div className="row g-3">
                    <div className="col-md-6">
                      <label className="form-label extra-small fw-bold text-muted">Full Name</label>
                      <input disabled={isLocked} type="text" className="form-control form-control-sm" value={editForm.BLO_Name || ''} onChange={e => setEditForm({ ...editForm, BLO_Name: e.target.value })} required />
                    </div>
                    <div className="col-md-3">
                      <label className="form-label extra-small fw-bold text-muted">Gender</label>
                      <select disabled={isLocked} className="form-select form-select-sm" value={editForm.Gender} onChange={e => setEditForm({ ...editForm, Gender: e.target.value as 'Male' | 'Female' | 'Other' })} required>
                        <option value="Male">Male</option>
                        <option value="Female">Female</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>
                    <div className="col-md-3">
                      <label className="form-label extra-small fw-bold text-muted">Mobile</label>
                      <input disabled={isLocked} type="text" className="form-control form-control-sm" value={editForm.Mobile} onChange={e => setEditForm({ ...editForm, Mobile: e.target.value })} />
                    </div>

                    <div className="col-md-4">
                      <label className="form-label extra-small fw-bold text-muted">Department</label>
                      <select
                        disabled={isLocked}
                        className="form-select form-select-sm shadow-sm"
                        value={editForm.Dept_ID}
                        onChange={e => handleDeptChange(e.target.value)}
                      >
                        <option value="">Select Department</option>
                        {departments.map(d => (
                          <option key={String(d.Dept_ID)} value={String(d.Dept_ID)}>
                            {getEntityLabel(d, ['Dept_Name', 'Department', 'Name'])}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="col-md-4">
                      <label className="form-label extra-small fw-bold text-muted">Designation</label>
                      <select
                        disabled={isLocked || !editForm.Dept_ID}
                        className="form-select form-select-sm shadow-sm"
                        value={editForm.Desg_ID}
                        onChange={e => setEditForm({ ...editForm, Desg_ID: e.target.value })}
                      >
                        <option value="">{editForm.Dept_ID ? (availableDesignations.length > 0 ? 'Select Designation' : 'No Designations Found') : 'Select Department First'}</option>
                        {availableDesignations.map(d => (
                          <option key={String(d.Desg_ID)} value={String(d.Desg_ID)}>
                            {getEntityLabel(d, ['Desg_Name', 'Designation', 'Name'])}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="col-md-4">
                      <label className="form-label extra-small fw-bold text-muted">EPIC (Voter ID)</label>
                      <input disabled={isLocked} type="text" className="form-control form-control-sm" value={editForm.EPIC || ''} onChange={e => setEditForm({ ...editForm, EPIC: e.target.value })} />
                    </div>
                  </div>
                </div>
              </div>

              <div className="card border-0 shadow-sm mb-5">
                <div className="card-body p-4 bg-white border-start border-primary border-5 rounded-end">
                  <h6 className="text-primary fw-bold text-uppercase small mb-4 d-flex align-items-center">
                    <i className="bi bi-credit-card-2-front me-2"></i>
                    Account Data
                  </h6>
                  <div className="row g-4">
                    <div className="col-md-6">
                      <div className="p-3 border rounded-3 bg-light h-100">
                        <label className="form-label fw-bold text-dark mb-2">IFSC Code <span className="text-danger">*</span></label>
                        <div className="input-group input-group-lg shadow-sm">
                          <input disabled={isLocked} type="text" className="form-control fw-bold text-primary text-uppercase" placeholder="Enter IFSC" maxLength={11} value={editForm.IFSC_Code} onChange={e => setEditForm({ ...editForm, IFSC_Code: e.target.value.toUpperCase().trim() })} required />
                          <button type="button" className="btn btn-primary" onClick={() => triggerIFSCSearch(editForm.IFSC_Code)} disabled={isSearching || isLocked}>{isSearching ? <i className="bi bi-arrow-repeat spin"></i> : 'Search'}</button>
                        </div>
                        {searchFeedback.type !== 'none' && <div className={`mt-2 small fw-bold text-${searchFeedback.type === 'error' ? 'danger' : 'success'}`}>{searchFeedback.message}</div>}
                        <div className="mt-3 p-3 rounded bg-white border border-info-subtle shadow-sm">
                          <div className="fw-bold text-dark">{currentBank?.Bank_Name || '---'}</div>
                          <div className="small text-secondary">{currentBranch?.Branch_Name || '---'}</div>
                        </div>
                      </div>
                    </div>
                    <div className="col-md-6">
                      <div className="p-3 border rounded-3 bg-light h-100">
                        <div className="mb-3">
                          <label className="form-label fw-bold text-dark mb-2">Account Number <span className="text-danger">*</span></label>
                          <input
                            disabled={isLocked}
                            type="text"
                            inputMode="numeric"
                            className="form-control form-control-lg shadow-sm fw-bold text-dark font-monospace"
                            value={String(editForm.Account_Number || '')}
                            onChange={e => setEditForm({ ...editForm, Account_Number: e.target.value.replace(/\D/g, '') })}
                            required
                          />
                        </div>
                        <div>
                          <label className="form-label fw-bold text-dark mb-2">Re-enter Account Number <span className="text-danger">*</span></label>
                          <input
                            disabled={isLocked}
                            type="text"
                            inputMode="numeric"
                            autoComplete="off"
                            onPaste={e => e.preventDefault()}
                            className={`form-control form-control-lg shadow-sm fw-bold font-monospace ${hasAccountMismatch ? 'is-invalid' : (editForm.Account_Number && accountNumbersMatch ? 'is-valid' : '')}`}
                            placeholder="Re-enter to confirm"
                            value={confirmAccountNumber}
                            onChange={e => setConfirmAccountNumber(e.target.value.replace(/\D/g, ''))}
                            required
                          />
                          {hasAccountMismatch ? (
                            <div className="invalid-feedback d-block small fw-semibold">
                              <i className="bi bi-x-circle me-1"></i>Account numbers do not match.
                            </div>
                          ) : editForm.Account_Number && accountNumbersMatch ? (
                            <div className="valid-feedback d-block small fw-semibold">
                              <i className="bi bi-check-circle me-1"></i>Account numbers match.
                            </div>
                          ) : (
                            <div className="form-text extra-small">Paste disabled on confirmation field to prevent typos.</div>
                          )}
                        </div>
                      </div>
                    </div>

                    {formDuplicates.length > 0 && (
                      <div className="col-12">
                        <div className="alert alert-warning border-warning mb-0 d-flex align-items-start gap-2">
                          <i className="bi bi-exclamation-triangle-fill fs-5 flex-shrink-0 mt-1"></i>
                          <div className="small">
                            <div className="fw-bold mb-1">
                              Duplicate Bank Account Detected ({formDuplicates.length} other {formDuplicates.length === 1 ? 'record' : 'records'})
                            </div>
                            <ul className="mb-0 ps-3">
                              {formDuplicates.slice(0, 5).map(dup => (
                                <li key={`${dup.category}-${dup.account.BLO_ID}`}>
                                  <strong>{CATEGORY_LABELS[dup.category]}</strong> • {dup.account.BLO_Name} ({formatUnitCode(dup.account, dup.category)}, {dup.account.Tehsil || dup.account.AC_Name})
                                </li>
                              ))}
                              {formDuplicates.length > 5 && <li>and {formDuplicates.length - 5} more...</li>}
                            </ul>
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="col-12">
                      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                        <label className="form-label small fw-bold text-secondary mb-0">
                          Passbook Document Proof (Max 4MB) <span className="text-danger">*</span>
                        </label>
                        {editForm.Account_Passbook_Doc && (
                          <button
                            type="button"
                            onClick={() => {
                              const opened = openDocumentInNewTab(editForm.Account_Passbook_Doc);
                              if (!opened) showToast('Unable to open document preview.', 'error');
                            }}
                            className="btn btn-outline-primary btn-sm fw-semibold"
                          >
                            <i className="bi bi-box-arrow-up-right me-1"></i>
                            Open in New Tab
                          </button>
                        )}
                      </div>
                      <input disabled={isLocked} type="file" className="form-control bg-white shadow-sm mb-3" onChange={handleFileChange} accept=".pdf,image/*" required={!editForm.Account_Passbook_Doc} />
                      {editForm.Account_Passbook_Doc && (
                        <div className="p-3 border rounded bg-white shadow-sm">{renderPreview(editForm.Account_Passbook_Doc)}</div>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-4 pt-3 border-top d-flex flex-wrap gap-2 justify-content-end">
                <button type="button" onClick={closeEditor} className="btn btn-outline-secondary px-4">Cancel</button>
                <button type="submit" disabled={isLocked || hasAccountMismatch} className="btn btn-primary px-5 shadow-sm fw-bold">
                  <i className="bi bi-check2-circle me-1"></i>
                  Update Account
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    );
  }

  const hasActiveFilters = Boolean(filterTehsil || filterAC || filterSearch || filterStatus !== 'all');

  return (
    <div className="container-fluid px-0 py-1">
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4">
        <div>
          <h3 className="fw-bold mb-1" style={{ letterSpacing: '-0.02em' }}>{CATEGORY_LABELS[type]} Bank Directory</h3>
          <p className="text-muted small mb-0">Update bank and passbook records for {CATEGORY_LABELS[type]} personnel.</p>
        </div>
        <span className="badge bg-primary-subtle text-primary border border-primary-subtle rounded-pill px-3 py-2 fw-semibold tabular-nums">
          {filteredAccounts.length} Records
        </span>
      </div>

      <div className="card p-3 mb-4">
        <div className="row g-2 align-items-center">
          {isAdmin && (
            <>
              <div className="col-12 col-sm-6 col-md-2">
                <select className="form-select form-select-sm" value={filterTehsil} onChange={e => setFilterTehsil(e.target.value)}>
                  <option value="">All Tehsils</option>
                  {uniqueTehsils.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <div className="col-12 col-sm-6 col-md-2">
                <select className="form-select form-select-sm" value={filterAC} onChange={e => setFilterAC(e.target.value)}>
                  <option value="">All Assemblies</option>
                  {uniqueACs.map(ac => <option key={ac} value={ac}>{ac}</option>)}
                </select>
              </div>
            </>
          )}
          <div className="col-12 col-sm-6 col-md-2">
            <select
              className="form-select form-select-sm"
              aria-label="Filter by status"
              value={filterStatus}
              onChange={e => setFilterStatus(e.target.value as StatusFilter)}
            >
              <option value="all">All Status</option>
              <option value="not_entered">Not Entered</option>
              <option value="pending">Pending Verification</option>
              <option value="verified">Verified</option>
              <option value="duplicate">Duplicate A/C</option>
            </select>
          </div>
          <div className="col-12 col-sm-6 col-md">
            <div className="input-group input-group-sm">
              <span className="input-group-text bg-light border-end-0 text-muted"><i className="bi bi-search"></i></span>
              <input
                type="text"
                className="form-control border-start-0 ps-1"
                placeholder={`Search ${type === 'supervisor' ? 'Sector' : 'Part'} No, Name, Mobile, A/C, or IFSC...`}
                value={filterSearch}
                onChange={e => setFilterSearch(e.target.value)}
              />
            </div>
          </div>
          {hasActiveFilters && (
            <div className="col-auto">
              <button
                className="btn btn-outline-secondary btn-sm fw-semibold"
                onClick={() => {
                  setFilterTehsil('');
                  setFilterAC('');
                  setFilterStatus('all');
                  setFilterSearch('');
                }}
              >
                <i className="bi bi-x-lg me-1"></i>Reset
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="card overflow-hidden">
        <div className="table-responsive">
          <table className="table modern-table align-middle mb-0">
            <thead>
              <tr>
                <th className="px-4">{type === 'supervisor' ? 'Sector' : 'Part'} / AC</th>
                <th className="px-4">Officer Name</th>
                <th className="px-4">Account Number</th>
                <th className="px-4">IFSC</th>
                <th className="px-4 text-center">Status</th>
                <th className="px-4 text-end">Action</th>
              </tr>
            </thead>
            <tbody>
              {paginatedAccounts.map(blo => {
                const status = getAccountStatus(blo);
                const dupCount = getDuplicateMatches(duplicateAccountMap, blo.Account_Number, type, blo.BLO_ID).length;
                return (
                  <tr key={blo.BLO_ID}>
                    <td className="px-4">
                      <span className="badge bg-light text-dark border font-monospace mb-1">{formatUnitCode(blo, type)}</span>
                      <div className="extra-small text-muted">{blo.AC_Name}</div>
                    </td>
                    <td className="px-4">
                      <div className="fw-semibold text-dark">{blo.BLO_Name}</div>
                      <div className="extra-small text-muted">
                        {getDesgName(blo.Desg_ID)}
                        {blo.Mobile ? ` • ${blo.Mobile}` : ''}
                      </div>
                    </td>
                    <td className="px-4 font-monospace small">
                      <div className={blo.Account_Number ? 'text-dark fw-medium' : 'text-muted'}>
                        {blo.Account_Number ? normalizeAccountNumber(blo.Account_Number) : 'Not entered'}
                      </div>
                      {dupCount > 0 && (
                        <span className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle mt-1" style={{ fontSize: '0.65rem' }}>
                          <i className="bi bi-exclamation-triangle-fill me-1"></i>Duplicate ({dupCount})
                        </span>
                      )}
                    </td>
                    <td className="px-4 font-monospace small text-secondary">{blo.IFSC_Code || '---'}</td>
                    <td className="px-4 text-center">
                      {status === 'verified' && (
                        <span className="badge bg-success-subtle text-success rounded-pill px-3 py-1 fw-semibold">
                          <span className="status-dot bg-success"></span>Verified
                        </span>
                      )}
                      {status === 'pending' && (
                        <span className="badge bg-warning-subtle text-warning-emphasis rounded-pill px-3 py-1 fw-semibold">
                          <span className="status-dot bg-warning"></span>Pending
                        </span>
                      )}
                      {status === 'not_entered' && (
                        <span className="badge bg-danger-subtle text-danger rounded-pill px-3 py-1 fw-semibold">
                          <span className="status-dot bg-danger"></span>Not Entered
                        </span>
                      )}
                    </td>
                    <td className="px-4 text-end">
                      <button onClick={() => handleEdit(blo)} className="btn btn-sm btn-outline-primary px-3">
                        <i className="bi bi-pencil me-1"></i>Edit
                      </button>
                    </td>
                  </tr>
                );
              })}
              {paginatedAccounts.length === 0 && (
                <tr>
                  <td colSpan={6} className="text-center py-5 text-muted small">
                    <i className="bi bi-inbox fs-2 d-block mb-2 opacity-50"></i>
                    No matching records found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="card-footer bg-white border-top px-4 py-3 d-flex flex-wrap justify-content-between align-items-center gap-2">
          <div className="d-flex align-items-center gap-2 small text-muted">
            <span>
              {filteredAccounts.length === 0
                ? 'Showing 0 of 0'
                : pageSize === 'all'
                  ? `Showing 1–${filteredAccounts.length} of ${filteredAccounts.length}`
                  : `Showing ${(currentPage - 1) * Number(pageSize) + 1}–${Math.min(currentPage * Number(pageSize), filteredAccounts.length)} of ${filteredAccounts.length}`}
            </span>
            <select
              className="form-select form-select-sm w-auto"
              aria-label="Rows per page"
              value={pageSize}
              onChange={e => setPageSize(e.target.value === 'all' ? 'all' : Number(e.target.value))}
            >
              <option value={10}>10 / page</option>
              <option value={15}>15 / page</option>
              <option value={25}>25 / page</option>
              <option value={50}>50 / page</option>
              <option value={100}>100 / page</option>
              <option value="all">All</option>
            </select>
          </div>
          <div className="d-flex align-items-center gap-2">
            <span className="small text-muted">Page {currentPage} of {totalPages}</span>
            <div className="btn-group btn-group-sm">
              <button
                type="button"
                className="btn btn-outline-secondary"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
              >
                Prev
              </button>
              <button
                type="button"
                className="btn btn-outline-secondary"
                disabled={currentPage >= totalPages}
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
              >
                Next
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default AccountEntry;