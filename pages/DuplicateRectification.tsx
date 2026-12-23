import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  AccountCategory,
  BLOAccount,
  Bank,
  BankBranch,
  Designation,
  User,
  UserType
} from '../types';
import { searchIFSC } from '../services/ifscService';
import { readAndCompressPassbookFile } from '../services/dataService';
import { useToast } from '../components/ToastContext';
import PassbookPreviewModal from '../components/PassbookPreviewModal';
import {
  AccountWithCategory,
  CATEGORY_LABELS,
  formatUnitCode,
  getDrivePreviewUrl,
  getDuplicateMatches,
  normalizeAccountNumber,
  openDocumentInNewTab
} from '../utils/accountHelpers';

interface DuplicateRectificationProps {
  user: User;
  banks: Bank[];
  branches: BankBranch[];
  designations: Designation[];
  duplicateAccountMap: Map<string, AccountWithCategory[]>;
  onUpdateAccount: (
    updated: BLOAccount,
    type: AccountCategory,
    newBank?: Bank,
    newBranch?: BankBranch
  ) => Promise<boolean>;
  onVerify: (
    bloId: string,
    verified: 'yes' | 'no',
    type: AccountCategory
  ) => Promise<boolean>;
}

interface DuplicateGroup {
  accountNumber: string;
  items: AccountWithCategory[];
  hasVerified: boolean;
  isCrossCategory: boolean;
  hasDifferentIFSC: boolean;
}

type GroupFilter = 'all' | 'has_verified' | 'unverified_only' | 'cross_category' | 'same_category';

const MAX_FILE_SIZE = 4 * 1024 * 1024; // 4MB

const getRecordKey = (category: AccountCategory, bloId: string) => `${category}:${bloId}`;

const categoryBadgeClass: Record<AccountCategory, string> = {
  blo: 'bg-primary-subtle text-primary border border-primary-subtle',
  avihit: 'bg-info-subtle text-info-emphasis border border-info-subtle',
  supervisor: 'bg-success-subtle text-success border border-success-subtle'
};

const DuplicateRectification: React.FC<DuplicateRectificationProps> = ({
  user,
  banks,
  branches,
  designations,
  duplicateAccountMap,
  onUpdateAccount,
  onVerify
}) => {
  const { showToast } = useToast();
  const isAdmin = user.User_Type === UserType.ADMIN;
  const userIdStr = String(user.User_ID).trim();

  const [filterMode, setFilterMode] = useState<GroupFilter>('all');
  const [filterTehsil, setFilterTehsil] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<number | 'all'>(5);

  const [previewDoc, setPreviewDoc] = useState<{ url: string; title: string } | null>(null);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<BLOAccount | null>(null);
  const [editCategory, setEditCategory] = useState<AccountCategory | null>(null);
  const [confirmAccountNumber, setConfirmAccountNumber] = useState('');
  const [isSearchingIFSC, setIsSearchingIFSC] = useState(false);
  const [ifscFeedback, setIfscFeedback] = useState<{ type: 'success' | 'error' | 'info' | 'none'; message: string }>({ type: 'none', message: '' });
  const [stagedBank, setStagedBank] = useState<Bank | null>(null);
  const [stagedBranch, setStagedBranch] = useState<BankBranch | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [revokingKey, setRevokingKey] = useState<string | null>(null);

  const lastSearchedIFSC = useRef<string>('');

  const allDuplicateGroups = useMemo<DuplicateGroup[]>(() => {
    const groups: DuplicateGroup[] = [];
    duplicateAccountMap.forEach((items, accountNumber) => {
      if (items.length < 2) return;
      if (!isAdmin) {
        const involvesUser = items.some(it => String(it.account.User_ID).trim() === userIdStr);
        if (!involvesUser) return;
      }

      const sortedItems = [...items].sort((a, b) => {
        if (a.category !== b.category) return a.category.localeCompare(b.category);
        return formatUnitCode(a.account, a.category).localeCompare(formatUnitCode(b.account, b.category));
      });

      const categories = new Set(sortedItems.map(i => i.category));
      const ifscs = new Set(sortedItems.map(i => String(i.account.IFSC_Code || '').trim().toUpperCase()).filter(Boolean));

      groups.push({
        accountNumber,
        items: sortedItems,
        hasVerified: sortedItems.some(i => i.account.Verified === 'yes'),
        isCrossCategory: categories.size > 1,
        hasDifferentIFSC: ifscs.size > 1
      });
    });

    return groups.sort((a, b) => {
      if (b.items.length !== a.items.length) return b.items.length - a.items.length;
      if (a.hasVerified !== b.hasVerified) return a.hasVerified ? -1 : 1;
      return a.accountNumber.localeCompare(b.accountNumber);
    });
  }, [duplicateAccountMap, isAdmin, userIdStr]);

  const uniqueTehsils = useMemo(() => {
    const set = new Set<string>();
    allDuplicateGroups.forEach(g => g.items.forEach(i => { if (i.account.Tehsil) set.add(i.account.Tehsil); }));
    return Array.from(set).sort();
  }, [allDuplicateGroups]);

  const filteredGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allDuplicateGroups.filter(g => {
      if (filterMode === 'has_verified' && !g.hasVerified) return false;
      if (filterMode === 'unverified_only' && g.hasVerified) return false;
      if (filterMode === 'cross_category' && !g.isCrossCategory) return false;
      if (filterMode === 'same_category' && g.isCrossCategory) return false;

      if (filterTehsil && !g.items.some(i => i.account.Tehsil === filterTehsil)) return false;

      if (q) {
        const partQ = q.replace(/^[ps]-/i, '');
        const matchAcct = g.accountNumber.toLowerCase().includes(q);
        const matchItem = g.items.some(it => {
          const a = it.account;
          const unitRaw = String(it.category === 'supervisor' ? (a.Sector_No || '') : (a.Part_No || '')).trim().toLowerCase();
          return (
            String(a.BLO_Name || '').toLowerCase().includes(q) ||
            String(a.Mobile || '').toLowerCase().includes(q) ||
            String(a.IFSC_Code || '').toLowerCase().includes(q) ||
            String(a.Tehsil || '').toLowerCase().includes(q) ||
            unitRaw.includes(partQ)
          );
        });
        if (!matchAcct && !matchItem) return false;
      }

      return true;
    });
  }, [allDuplicateGroups, filterMode, filterTehsil, searchQuery]);

  const totalAffectedRecords = useMemo(
    () => allDuplicateGroups.reduce((sum, g) => sum + g.items.length, 0),
    [allDuplicateGroups]
  );

  const verifiedGroupsCount = useMemo(
    () => allDuplicateGroups.filter(g => g.hasVerified).length,
    [allDuplicateGroups]
  );

  const crossCategoryCount = useMemo(
    () => allDuplicateGroups.filter(g => g.isCrossCategory).length,
    [allDuplicateGroups]
  );

  const totalPages = pageSize === 'all' ? 1 : Math.max(1, Math.ceil(filteredGroups.length / Number(pageSize)));
  const paginatedGroups = useMemo(() => {
    if (pageSize === 'all') return filteredGroups;
    const start = (currentPage - 1) * Number(pageSize);
    return filteredGroups.slice(start, start + Number(pageSize));
  }, [filteredGroups, currentPage, pageSize]);

  useEffect(() => {
    setCurrentPage(1);
  }, [filterMode, filterTehsil, searchQuery, pageSize]);

  useEffect(() => {
    if (currentPage > totalPages) setCurrentPage(totalPages);
  }, [currentPage, totalPages]);

  const getDesgName = (id: string) => {
    const desg = designations.find(d => String(d.Desg_ID).trim() === String(id).trim());
    return desg ? desg.Desg_Name : 'Officer';
  };

  const getBankName = (bankId: string) =>
    banks.find(b => String(b.Bank_ID).trim() === String(bankId).trim())?.Bank_Name || '---';

  const getBranchName = (branchId: string) =>
    branches.find(br => String(br.Branch_ID).trim() === String(branchId).trim())?.Branch_Name || '---';

  const canEditRecord = (item: AccountWithCategory) => {
    if (isAdmin) return true;
    return String(item.account.User_ID).trim() === userIdStr;
  };

  const startEditing = (item: AccountWithCategory) => {
    if (item.account.Verified === 'yes') {
      showToast('Please revoke verification first before editing this account.', 'warning');
      return;
    }
    if (!canEditRecord(item)) {
      showToast('This record belongs to another officer area.', 'warning');
      return;
    }
    const cleanAcct = normalizeAccountNumber(item.account.Account_Number);
    const normalizedGender =
      item.account.Gender === 'Male' || item.account.Gender === 'Female' || item.account.Gender === 'Other'
        ? item.account.Gender
        : 'Male';

    setEditingKey(getRecordKey(item.category, item.account.BLO_ID));
    setEditCategory(item.category);
    setEditForm({
      ...item.account,
      Gender: normalizedGender,
      Account_Number: cleanAcct
    });
    setConfirmAccountNumber(cleanAcct);
    setIfscFeedback({ type: 'none', message: '' });
    setStagedBank(null);
    setStagedBranch(null);
    lastSearchedIFSC.current = item.account.IFSC_Code || '';
  };

  const cancelEditing = () => {
    setEditingKey(null);
    setEditForm(null);
    setEditCategory(null);
    setConfirmAccountNumber('');
    setIfscFeedback({ type: 'none', message: '' });
    setStagedBank(null);
    setStagedBranch(null);
    lastSearchedIFSC.current = '';
  };

  const handleRevokeVerification = async (item: AccountWithCategory) => {
    if (!isAdmin) {
      showToast('Only administrators can revoke verification.', 'warning');
      return;
    }
    const key = getRecordKey(item.category, item.account.BLO_ID);
    setRevokingKey(key);
    try {
      const ok = await onVerify(item.account.BLO_ID, 'no', item.category);
      if (ok) {
        showToast('Verification revoked. You can now edit this record.', 'info');
      }
    } finally {
      setRevokingKey(null);
    }
  };

  const triggerIFSCSearch = async (ifscCode: string) => {
    if (!ifscCode || ifscCode.length !== 11) {
      setIfscFeedback({ type: 'error', message: 'Enter a valid 11-digit IFSC code.' });
      return;
    }

    setIsSearchingIFSC(true);
    setIfscFeedback({ type: 'none', message: '' });
    setStagedBank(null);
    setStagedBranch(null);
    lastSearchedIFSC.current = ifscCode;

    const localBranch = branches.find(br => String(br.IFSC_Code).toUpperCase() === ifscCode.toUpperCase());
    if (localBranch) {
      setEditForm(prev => (prev ? { ...prev, Bank_ID: localBranch.Bank_ID, Branch_ID: localBranch.Branch_ID } : null));
      setStagedBranch(localBranch);
      setIfscFeedback({ type: 'success', message: 'Branch found in directory.' });
      setIsSearchingIFSC(false);
      return;
    }

    try {
      const result = await searchIFSC(ifscCode);
      if (result) {
        const normalizedBankName = result.bankName.trim().toUpperCase();
        const existingBank = banks.find(b => String(b.Bank_Name).toUpperCase() === normalizedBankName);

        let targetBankId = '';
        let newBankObj: Bank | null = null;
        if (existingBank) {
          targetBankId = existingBank.Bank_ID;
        } else {
          const bankNums = banks.map(b => {
            const m = b.Bank_ID.match(/\d+/);
            return m ? parseInt(m[0], 10) : 0;
          });
          targetBankId = `B_${bankNums.length > 0 ? Math.max(...bankNums) + 1 : 1}`;
          newBankObj = {
            Bank_ID: targetBankId,
            Bank_Name: result.bankName.toUpperCase(),
            T_STMP_ADD: new Date().toISOString(),
            T_STMP_UPD: new Date().toISOString()
          };
        }

        const branchNums = branches.map(br => {
          const m = br.Branch_ID.match(/\d+/);
          return m ? parseInt(m[0], 10) : 0;
        });
        const targetBranchId = `BR_${branchNums.length > 0 ? Math.max(...branchNums) + 1 : 1}`;
        const newBranchObj: BankBranch = {
          Branch_ID: targetBranchId,
          Branch_Name: result.branchName.toUpperCase(),
          IFSC_Code: result.ifsc.toUpperCase(),
          Bank_ID: targetBankId,
          T_STMP_ADD: new Date().toISOString(),
          T_STMP_UPD: new Date().toISOString()
        };

        setEditForm(prev =>
          prev
            ? {
                ...prev,
                IFSC_Code: result.ifsc.toUpperCase(),
                Bank_ID: targetBankId,
                Branch_ID: targetBranchId
              }
            : null
        );
        if (newBankObj) setStagedBank(newBankObj);
        setStagedBranch(newBranchObj);
        setIfscFeedback({ type: 'info', message: `Found: ${result.bankName} — ${result.branchName}` });
      } else {
        setIfscFeedback({ type: 'error', message: 'IFSC code not found.' });
      }
    } catch {
      setIfscFeedback({ type: 'error', message: 'IFSC lookup failed.' });
    } finally {
      setIsSearchingIFSC(false);
    }
  };

  useEffect(() => {
    if (editForm && String(editForm.IFSC_Code || '').length === 11 && editForm.IFSC_Code !== lastSearchedIFSC.current) {
      triggerIFSCSearch(editForm.IFSC_Code);
    }
  }, [editForm?.IFSC_Code]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !editForm) return;
    try {
      const dataUrl = await readAndCompressPassbookFile(file, MAX_FILE_SIZE);
      setEditForm(prev => (prev ? { ...prev, Account_Passbook_Doc: dataUrl } : null));
      showToast('Passbook document attached and ready to save.', 'info', 2500);
    } catch (err: any) {
      showToast(err?.message || 'Failed to process file.', 'error', 6000);
      e.target.value = '';
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editForm || !editCategory) return;

    const cleanAcct = normalizeAccountNumber(editForm.Account_Number);
    const cleanConfirm = normalizeAccountNumber(confirmAccountNumber);

    if (!cleanAcct || cleanAcct.length < 5) {
      showToast('Please enter a valid account number (at least 5 digits).', 'warning');
      return;
    }
    if (cleanAcct !== cleanConfirm) {
      showToast('Account Number and Re-entered Account Number do not match.', 'error');
      return;
    }
    if (!editForm.IFSC_Code || editForm.IFSC_Code.length !== 11) {
      showToast('Please enter a valid 11-digit IFSC code.', 'warning');
      return;
    }
    if (!editForm.Account_Passbook_Doc) {
      showToast('Passbook document is mandatory.', 'warning');
      return;
    }

    const remainingCollisions = getDuplicateMatches(
      duplicateAccountMap,
      cleanAcct,
      editCategory,
      editForm.BLO_ID
    );
    if (remainingCollisions.length > 0) {
      showToast(
        `Warning: This account number still matches ${remainingCollisions.length} other record(s).`,
        'warning',
        5000
      );
    }

    setIsSaving(true);
    try {
      const ok = await onUpdateAccount(
        { ...editForm, Account_Number: cleanAcct },
        editCategory,
        stagedBank || undefined,
        stagedBranch || undefined
      );
      if (ok) {
        if (remainingCollisions.length === 0) {
          showToast('Duplicate rectified! Account number is now unique.', 'success', 4000);
        }
        cancelEditing();
      }
    } finally {
      setIsSaving(false);
    }
  };

  const renderPassbookPreview = (docUrl: string, title: string) => {
    if (!docUrl) {
      return (
        <div className="d-flex flex-column align-items-center justify-content-center text-muted bg-light border rounded-3 p-4" style={{ height: '240px' }}>
          <i className="bi bi-file-earmark-x fs-2 opacity-50 mb-1"></i>
          <span className="small">No passbook document uploaded</span>
        </div>
      );
    }

    const isDrive = docUrl.includes('drive.google.com');
    const isPdf = docUrl.startsWith('data:application/pdf') || /\.pdf(\?|$)/i.test(docUrl);
    const isImage =
      docUrl.startsWith('data:image') ||
      (!isDrive && !isPdf && /\.(jpg|jpeg|png|webp|gif|bmp|svg)(\?|$)/i.test(docUrl));

    const previewSrc = isDrive ? getDrivePreviewUrl(docUrl) : docUrl;

    return (
      <div className="border rounded-3 overflow-hidden bg-light position-relative">
        <div className="d-flex justify-content-between align-items-center px-2 py-1 bg-white border-bottom">
          <span className="extra-small fw-semibold text-secondary text-truncate me-2">
            <i className="bi bi-file-earmark-text text-primary me-1"></i>
            Passbook Preview
          </span>
          <div className="d-flex gap-1 flex-shrink-0">
            <button
              type="button"
              onClick={() => setPreviewDoc({ url: docUrl, title })}
              className="btn btn-primary btn-sm py-0 px-2 extra-small"
              title="Open full-screen zoom & rotate viewer"
            >
              <i className="bi bi-arrows-fullscreen me-1"></i>Zoom
            </button>
            <button
              type="button"
              onClick={() => {
                const opened = openDocumentInNewTab(docUrl);
                if (!opened) showToast('Unable to open document in a new tab.', 'error');
              }}
              className="btn btn-outline-secondary btn-sm py-0 px-2 extra-small"
              title="Open in new tab"
            >
              <i className="bi bi-box-arrow-up-right"></i>
            </button>
          </div>
        </div>

        <div style={{ height: '240px', backgroundColor: '#f8fafc' }} className="d-flex align-items-center justify-content-center overflow-hidden">
          {isImage ? (
            <button
              type="button"
              onClick={() => setPreviewDoc({ url: docUrl, title })}
              className="btn p-0 border-0 w-100 h-100 d-flex align-items-center justify-content-center bg-transparent"
              aria-label={`Zoom passbook for ${title}`}
            >
              <img
                src={docUrl}
                alt={title}
                className="img-fluid"
                style={{ maxHeight: '100%', maxWidth: '100%', objectFit: 'contain' }}
              />
            </button>
          ) : (
            <iframe
              src={previewSrc}
              title={title}
              className="w-100 h-100 border-0 bg-white"
              allow="autoplay"
            ></iframe>
          )}
        </div>
      </div>
    );
  };

  const hasActiveFilters = Boolean(filterMode !== 'all' || filterTehsil || searchQuery);

  return (
    <div className="container-fluid px-0 py-1 pb-5">
      {/* Header */}
      <div className="card p-4 mb-4">
        <div className="d-flex flex-column flex-md-row justify-content-between align-items-md-center gap-3">
          <div>
            <div className="d-flex align-items-center gap-2 mb-1">
              <h3 className="fw-bold mb-0" style={{ letterSpacing: '-0.02em' }}>Duplicate Rectification</h3>
              <span className={`badge rounded-pill px-3 py-1 fw-semibold tabular-nums ${allDuplicateGroups.length > 0 ? 'bg-warning-subtle text-warning-emphasis border border-warning-subtle' : 'bg-success-subtle text-success border border-success-subtle'}`}>
                {allDuplicateGroups.length} {allDuplicateGroups.length === 1 ? 'Group' : 'Groups'}
              </span>
            </div>
            <p className="text-muted small mb-0">
              Compare duplicate bank accounts side by side with live passbook previews. Revoke verification if locked, then edit to fix typos.
            </p>
          </div>
          {allDuplicateGroups.length === 0 && (
            <span className="badge bg-success-subtle text-success px-3 py-2 rounded-pill fw-semibold">
              <i className="bi bi-check-circle-fill me-1"></i>All Accounts Unique
            </span>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="row g-3 mb-4">
        <div className="col-6 col-xl-3">
          <div className="card p-3 p-sm-4 h-100">
            <div className="d-flex justify-content-between align-items-start mb-1">
              <span className="text-muted text-uppercase fw-bold" style={{ fontSize: '0.67rem', letterSpacing: '0.06em' }}>Duplicate Groups</span>
              <span className="bg-warning-subtle text-warning-emphasis rounded-3 d-inline-flex align-items-center justify-content-center" style={{ width: '34px', height: '34px' }}>
                <i className="bi bi-files"></i>
              </span>
            </div>
            <div className="fw-bold fs-2 text-dark tabular-nums">{allDuplicateGroups.length}</div>
          </div>
        </div>
        <div className="col-6 col-xl-3">
          <div className="card p-3 p-sm-4 h-100">
            <div className="d-flex justify-content-between align-items-start mb-1">
              <span className="text-muted text-uppercase fw-bold" style={{ fontSize: '0.67rem', letterSpacing: '0.06em' }}>Affected Records</span>
              <span className="bg-danger-subtle text-danger rounded-3 d-inline-flex align-items-center justify-content-center" style={{ width: '34px', height: '34px' }}>
                <i className="bi bi-people"></i>
              </span>
            </div>
            <div className="fw-bold fs-2 text-dark tabular-nums">{totalAffectedRecords}</div>
          </div>
        </div>
        <div className="col-6 col-xl-3">
          <div className="card p-3 p-sm-4 h-100">
            <div className="d-flex justify-content-between align-items-start mb-1">
              <span className="text-muted text-uppercase fw-bold" style={{ fontSize: '0.67rem', letterSpacing: '0.06em' }}>With Verified</span>
              <span className="bg-info-subtle text-info-emphasis rounded-3 d-inline-flex align-items-center justify-content-center" style={{ width: '34px', height: '34px' }}>
                <i className="bi bi-shield-exclamation"></i>
              </span>
            </div>
            <div className="fw-bold fs-2 text-dark tabular-nums">{verifiedGroupsCount}</div>
          </div>
        </div>
        <div className="col-6 col-xl-3">
          <div className="card p-3 p-sm-4 h-100">
            <div className="d-flex justify-content-between align-items-start mb-1">
              <span className="text-muted text-uppercase fw-bold" style={{ fontSize: '0.67rem', letterSpacing: '0.06em' }}>Cross-Category</span>
              <span className="bg-primary-subtle text-primary rounded-3 d-inline-flex align-items-center justify-content-center" style={{ width: '34px', height: '34px' }}>
                <i className="bi bi-diagram-3"></i>
              </span>
            </div>
            <div className="fw-bold fs-2 text-dark tabular-nums">{crossCategoryCount}</div>
          </div>
        </div>
      </div>

      {/* Filters */}
      {allDuplicateGroups.length > 0 && (
        <div className="card p-3 mb-4">
          <div className="row g-2 align-items-center">
            <div className="col-12 col-sm-6 col-md-3">
              <select
                className="form-select form-select-sm"
                aria-label="Filter duplicate groups"
                value={filterMode}
                onChange={e => setFilterMode(e.target.value as GroupFilter)}
              >
                <option value="all">All Duplicate Groups</option>
                <option value="has_verified">Contains Verified Account</option>
                <option value="unverified_only">Unverified Only</option>
                <option value="cross_category">Cross-Category (BLO / Avihit / Sup)</option>
                <option value="same_category">Same Category Only</option>
              </select>
            </div>
            {isAdmin && (
              <div className="col-12 col-sm-6 col-md-2">
                <select
                  className="form-select form-select-sm"
                  aria-label="Filter by Tehsil"
                  value={filterTehsil}
                  onChange={e => setFilterTehsil(e.target.value)}
                >
                  <option value="">All Tehsils</option>
                  {uniqueTehsils.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
            )}
            <div className="col-12 col-md">
              <div className="input-group input-group-sm">
                <span className="input-group-text bg-light border-end-0 text-muted"><i className="bi bi-search"></i></span>
                <input
                  type="text"
                  className="form-control border-start-0 ps-1"
                  placeholder="Search account number, name, Part/Sector, mobile, or IFSC..."
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                />
              </div>
            </div>
            {hasActiveFilters && (
              <div className="col-auto">
                <button
                  type="button"
                  onClick={() => {
                    setFilterMode('all');
                    setFilterTehsil('');
                    setSearchQuery('');
                  }}
                  className="btn btn-outline-secondary btn-sm fw-semibold"
                >
                  <i className="bi bi-x-lg me-1"></i>Reset
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Empty State */}
      {allDuplicateGroups.length === 0 ? (
        <div className="card p-5 text-center">
          <div className="rounded-circle bg-success-subtle text-success d-inline-flex align-items-center justify-content-center mx-auto mb-3" style={{ width: '72px', height: '72px' }}>
            <i className="bi bi-patch-check-fill fs-1"></i>
          </div>
          <h4 className="fw-bold text-dark mb-1">No Duplicate Accounts Found</h4>
          <p className="text-muted small mb-0">
            Every entered bank account number{isAdmin ? ' across all categories' : ' in your assigned area'} is currently unique.
          </p>
        </div>
      ) : filteredGroups.length === 0 ? (
        <div className="card p-5 text-center text-muted">
          <i className="bi bi-search fs-1 opacity-25 mb-2"></i>
          <div className="fw-semibold">No duplicate groups match your current filters.</div>
        </div>
      ) : (
        <>
          <div className="d-flex flex-column gap-4">
            {paginatedGroups.map(group => (
              <div key={group.accountNumber} className="card overflow-hidden">
                {/* Group Header */}
                <div className="card-header bg-white border-bottom px-4 py-3 d-flex flex-wrap justify-content-between align-items-center gap-2">
                  <div className="d-flex flex-wrap align-items-center gap-2">
                    <span className="bg-warning-subtle text-warning-emphasis rounded-3 d-inline-flex align-items-center justify-content-center" style={{ width: '36px', height: '36px' }}>
                      <i className="bi bi-exclamation-triangle-fill"></i>
                    </span>
                    <div>
                      <div className="extra-small text-muted fw-bold text-uppercase" style={{ letterSpacing: '0.05em' }}>Duplicate Account Number</div>
                      <div className="fw-bold fs-5 font-monospace text-dark lh-sm">{group.accountNumber}</div>
                    </div>
                  </div>
                  <div className="d-flex flex-wrap align-items-center gap-2">
                    <span className="badge bg-danger-subtle text-danger rounded-pill px-3 py-1 fw-semibold tabular-nums">
                      {group.items.length} Records Match
                    </span>
                    {group.isCrossCategory && (
                      <span className="badge bg-primary-subtle text-primary rounded-pill px-3 py-1 fw-semibold">
                        Cross-Category
                      </span>
                    )}
                    {group.hasDifferentIFSC && (
                      <span className="badge bg-dark-subtle text-dark rounded-pill px-3 py-1 fw-semibold">
                        IFSC Differs
                      </span>
                    )}
                    {group.hasVerified && (
                      <span className="badge bg-success-subtle text-success rounded-pill px-3 py-1 fw-semibold">
                        <span className="status-dot bg-success"></span>Contains Verified
                      </span>
                    )}
                  </div>
                </div>

                {/* Side-by-Side Account Cards */}
                <div className="card-body p-3 p-sm-4 bg-light-subtle">
                  <div className="row g-3">
                    {group.items.map(item => {
                      const key = getRecordKey(item.category, item.account.BLO_ID);
                      const isVerified = item.account.Verified === 'yes';
                      const isEditing = editingKey === key && editForm !== null;
                      const isRevoking = revokingKey === key;
                      const editable = canEditRecord(item);
                      const acctMismatch =
                        isEditing &&
                        Boolean(editForm.Account_Number || confirmAccountNumber) &&
                        normalizeAccountNumber(editForm.Account_Number) !== normalizeAccountNumber(confirmAccountNumber);
                      const acctMatches =
                        isEditing &&
                        Boolean(editForm.Account_Number) &&
                        normalizeAccountNumber(editForm.Account_Number) === normalizeAccountNumber(confirmAccountNumber);
                      const activeCollisions = isEditing
                        ? getDuplicateMatches(duplicateAccountMap, editForm.Account_Number, item.category, item.account.BLO_ID)
                        : [];

                      return (
                        <div key={key} className="col-12 col-xl-6">
                          <div className={`card h-100 d-flex flex-column overflow-hidden ${isEditing ? 'border-primary border-2 shadow' : ''}`}>
                            {/* Card Top Bar */}
                            <div className="px-3 py-2 bg-white border-bottom d-flex flex-wrap justify-content-between align-items-center gap-2">
                              <div className="d-flex align-items-center gap-2">
                                <span className={`badge rounded-pill px-2 py-1 ${categoryBadgeClass[item.category]}`}>
                                  {CATEGORY_LABELS[item.category]}
                                </span>
                                <span className="badge bg-light text-dark border font-monospace">
                                  {formatUnitCode(item.account, item.category)}
                                </span>
                                {!editable && (
                                  <span className="badge bg-secondary-subtle text-secondary rounded-pill extra-small">
                                    Other Officer
                                  </span>
                                )}
                              </div>
                              {isVerified ? (
                                <span className="badge bg-success-subtle text-success rounded-pill px-2 py-1 fw-semibold">
                                  <span className="status-dot bg-success"></span>Verified
                                </span>
                              ) : (
                                <span className="badge bg-warning-subtle text-warning-emphasis rounded-pill px-2 py-1 fw-semibold">
                                  <span className="status-dot bg-warning"></span>Pending
                                </span>
                              )}
                            </div>

                            <div className="p-3 d-flex flex-column gap-3 flex-grow-1">
                              {/* Passbook Preview ALWAYS visible in front of the user */}
                              {renderPassbookPreview(
                                isEditing ? editForm.Account_Passbook_Doc : item.account.Account_Passbook_Doc,
                                `${CATEGORY_LABELS[item.category]} ${formatUnitCode(item.account, item.category)} — ${item.account.BLO_Name}`
                              )}

                              {!isEditing ? (
                                <>
                                  {/* Officer Meta */}
                                  <div>
                                    <h6 className="fw-bold text-dark mb-1">{item.account.BLO_Name}</h6>
                                    <div className="extra-small text-muted d-flex flex-wrap gap-2">
                                      <span><i className="bi bi-briefcase me-1"></i>{getDesgName(item.account.Desg_ID)}</span>
                                      <span><i className="bi bi-geo-alt me-1"></i>{item.account.Tehsil} ({item.account.AC_Name})</span>
                                      <span className="font-monospace"><i className="bi bi-phone me-1"></i>{item.account.Mobile || 'N/A'}</span>
                                    </div>
                                  </div>

                                  {/* Bank Details Box */}
                                  <div className="p-3 rounded-3 border bg-light-subtle small">
                                    <div className="row g-2">
                                      <div className="col-sm-7">
                                        <div className="extra-small text-muted fw-semibold text-uppercase">Account Number</div>
                                        <div className="fw-bold font-monospace text-dark fs-6 text-break">
                                          {normalizeAccountNumber(item.account.Account_Number)}
                                        </div>
                                      </div>
                                      <div className="col-sm-5">
                                        <div className="extra-small text-muted fw-semibold text-uppercase">IFSC Code</div>
                                        <div className={`fw-bold font-monospace fs-6 ${group.hasDifferentIFSC ? 'text-danger' : 'text-primary'}`}>
                                          {item.account.IFSC_Code || '---'}
                                        </div>
                                      </div>
                                      <div className="col-12 pt-1 border-top">
                                        <div className="fw-semibold text-dark text-truncate">{getBankName(item.account.Bank_ID)}</div>
                                        <div className="extra-small text-muted text-truncate">{getBranchName(item.account.Branch_ID)}</div>
                                      </div>
                                    </div>
                                  </div>

                                  {/* Action Bar */}
                                  <div className="mt-auto pt-2 border-top d-flex flex-wrap justify-content-between align-items-center gap-2">
                                    {isVerified ? (
                                      <>
                                        <span className="extra-small text-muted">
                                          <i className="bi bi-lock-fill text-success me-1"></i>
                                          {isAdmin ? 'Revoke verification to edit this record' : 'Only Admin can revoke verified records'}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => handleRevokeVerification(item)}
                                          disabled={!isAdmin || isRevoking}
                                          className="btn btn-outline-danger btn-sm fw-semibold"
                                        >
                                          {isRevoking ? (
                                            <><span className="spinner-border spinner-border-sm me-1"></span>Revoking...</>
                                          ) : (
                                            <><i className="bi bi-x-circle me-1"></i>Revoke Verification</>
                                          )}
                                        </button>
                                      </>
                                    ) : (
                                      <>
                                        <span className="extra-small text-muted">
                                          {editable ? 'Ready to rectify if incorrect' : 'View only (other officer)'}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => startEditing(item)}
                                          disabled={!editable}
                                          className="btn btn-primary btn-sm px-3 fw-semibold"
                                        >
                                          <i className="bi bi-pencil-square me-1"></i>Edit Account
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </>
                              ) : (
                                /* Inline Edit Form keeping the sibling card visible side by side */
                                <form onSubmit={handleSaveEdit} className="d-flex flex-column gap-3 flex-grow-1">
                                  <div className="alert alert-primary py-2 px-3 extra-small mb-0 d-flex align-items-center gap-2 rounded-3">
                                    <i className="bi bi-pencil-fill flex-shrink-0"></i>
                                    <span>Editing <strong>{item.account.BLO_Name}</strong> — compare with the adjacent passbook before saving.</span>
                                  </div>

                                  <div className="row g-2">
                                    <div className="col-sm-7">
                                      <label className="form-label extra-small fw-bold text-secondary mb-1">Officer Name</label>
                                      <input
                                        type="text"
                                        className="form-control form-control-sm"
                                        value={editForm.BLO_Name || ''}
                                        onChange={e => setEditForm(prev => (prev ? { ...prev, BLO_Name: e.target.value } : null))}
                                        required
                                      />
                                    </div>
                                    <div className="col-sm-5">
                                      <label className="form-label extra-small fw-bold text-secondary mb-1">Mobile</label>
                                      <input
                                        type="text"
                                        className="form-control form-control-sm font-monospace"
                                        value={editForm.Mobile || ''}
                                        onChange={e => setEditForm(prev => (prev ? { ...prev, Mobile: e.target.value } : null))}
                                      />
                                    </div>

                                    <div className="col-12">
                                      <label className="form-label extra-small fw-bold text-secondary mb-1">IFSC Code <span className="text-danger">*</span></label>
                                      <div className="input-group input-group-sm">
                                        <input
                                          type="text"
                                          className="form-control font-monospace fw-semibold text-uppercase"
                                          maxLength={11}
                                          value={editForm.IFSC_Code || ''}
                                          onChange={e => setEditForm(prev => (prev ? { ...prev, IFSC_Code: e.target.value.toUpperCase().trim() } : null))}
                                          required
                                        />
                                        <button
                                          type="button"
                                          onClick={() => triggerIFSCSearch(editForm.IFSC_Code)}
                                          disabled={isSearchingIFSC}
                                          className="btn btn-dark"
                                        >
                                          {isSearchingIFSC ? <i className="bi bi-arrow-repeat spin"></i> : 'Lookup'}
                                        </button>
                                      </div>
                                      {ifscFeedback.type !== 'none' && (
                                        <div className={`extra-small mt-1 fw-semibold text-${ifscFeedback.type === 'error' ? 'danger' : 'success'}`}>
                                          {ifscFeedback.message}
                                        </div>
                                      )}
                                      <div className="extra-small text-muted mt-1">
                                        {(stagedBank?.Bank_Name || getBankName(editForm.Bank_ID))} • {(stagedBranch?.Branch_Name || getBranchName(editForm.Branch_ID))}
                                      </div>
                                    </div>

                                    <div className="col-sm-6">
                                      <label className="form-label extra-small fw-bold text-secondary mb-1">Account Number <span className="text-danger">*</span></label>
                                      <input
                                        type="text"
                                        inputMode="numeric"
                                        className="form-control form-control-sm font-monospace fw-bold"
                                        value={editForm.Account_Number || ''}
                                        onChange={e => setEditForm(prev => (prev ? { ...prev, Account_Number: e.target.value.replace(/\D/g, '') } : null))}
                                        required
                                      />
                                    </div>
                                    <div className="col-sm-6">
                                      <label className="form-label extra-small fw-bold text-secondary mb-1">Re-enter Account No. <span className="text-danger">*</span></label>
                                      <input
                                        type="text"
                                        inputMode="numeric"
                                        autoComplete="off"
                                        onPaste={e => e.preventDefault()}
                                        className={`form-control form-control-sm font-monospace fw-bold ${acctMismatch ? 'is-invalid' : acctMatches ? 'is-valid' : ''}`}
                                        value={confirmAccountNumber}
                                        onChange={e => setConfirmAccountNumber(e.target.value.replace(/\D/g, ''))}
                                        required
                                      />
                                      {acctMismatch && <div className="invalid-feedback d-block extra-small">Numbers do not match.</div>}
                                    </div>

                                    {activeCollisions.length > 0 && (
                                      <div className="col-12">
                                        <div className="alert alert-warning py-1 px-2 extra-small mb-0">
                                          <i className="bi bi-exclamation-triangle-fill me-1"></i>
                                          Still matches {activeCollisions.length} other record(s): {activeCollisions.slice(0, 2).map(d => `${CATEGORY_LABELS[d.category]} ${formatUnitCode(d.account, d.category)}`).join(', ')}.
                                        </div>
                                      </div>
                                    )}

                                    <div className="col-12">
                                      <label className="form-label extra-small fw-bold text-secondary mb-1">Replace Passbook Document (Optional)</label>
                                      <input
                                        type="file"
                                        className="form-control form-control-sm"
                                        accept="image/*,.pdf"
                                        onChange={handleFileChange}
                                      />
                                    </div>
                                  </div>

                                  <div className="mt-auto pt-2 border-top d-flex justify-content-end gap-2">
                                    <button
                                      type="button"
                                      onClick={cancelEditing}
                                      disabled={isSaving}
                                      className="btn btn-outline-secondary btn-sm px-3"
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="submit"
                                      disabled={isSaving || acctMismatch}
                                      className="btn btn-primary btn-sm px-4 fw-semibold"
                                    >
                                      {isSaving ? (
                                        <><span className="spinner-border spinner-border-sm me-1"></span>Saving...</>
                                      ) : (
                                        <><i className="bi bi-check2-circle me-1"></i>Save Changes</>
                                      )}
                                    </button>
                                  </div>
                                </form>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Pagination */}
          <div className="card mt-4 px-4 py-3 d-flex flex-wrap flex-row justify-content-between align-items-center gap-2">
            <div className="d-flex align-items-center gap-2 small text-muted tabular-nums">
              <span>
                {pageSize === 'all'
                  ? `Showing 1–${filteredGroups.length} of ${filteredGroups.length} groups`
                  : `Showing ${(currentPage - 1) * Number(pageSize) + 1}–${Math.min(currentPage * Number(pageSize), filteredGroups.length)} of ${filteredGroups.length} groups`}
              </span>
              <select
                className="form-select form-select-sm w-auto"
                aria-label="Groups per page"
                value={pageSize}
                onChange={e => setPageSize(e.target.value === 'all' ? 'all' : Number(e.target.value))}
              >
                <option value={5}>5 / page</option>
                <option value={10}>10 / page</option>
                <option value={20}>20 / page</option>
                <option value="all">All</option>
              </select>
            </div>
            <div className="d-flex align-items-center gap-2">
              <span className="small text-muted tabular-nums">Page {currentPage} of {totalPages}</span>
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
        </>
      )}

      {previewDoc && (
        <PassbookPreviewModal
          docUrl={previewDoc.url}
          title={previewDoc.title}
          onClose={() => setPreviewDoc(null)}
          onOpenError={() => showToast('Unable to open document in a new tab.', 'error')}
        />
      )}
    </div>
  );
};

export default DuplicateRectification;
