import React, { useState, useEffect, useRef, useMemo } from 'react';
import { BLOAccount, Bank, BankBranch, Department, Designation, AccountCategory } from '../types';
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

interface BLOAppProps {
  accounts: BLOAccount[];
  banks: Bank[];
  branches: BankBranch[];
  departments: Department[];
  designations: Designation[];
  duplicateAccountMap: Map<string, AccountWithCategory[]>;
  initialBLO?: BLOAccount | null;
  initialAuthStep?: 'login' | 'change-pin' | 'dashboard' | 'edit';
  onUpdateAccount: (updated: BLOAccount, type: AccountCategory, newBank?: Bank, newBranch?: BankBranch) => Promise<boolean>;
  onSwitchToOfficerLogin?: () => void;
  onLogout: () => void;
}

const MAX_FILE_SIZE = 4 * 1024 * 1024; // 4MB

const BLOApp: React.FC<BLOAppProps> = ({
  accounts,
  banks,
  branches,
  duplicateAccountMap,
  initialBLO = null,
  initialAuthStep = 'login',
  onUpdateAccount,
  onSwitchToOfficerLogin,
  onLogout
}) => {
  const { showToast } = useToast();
  const [authStep, setAuthStep] = useState<'login' | 'change-pin' | 'dashboard' | 'edit'>(
    initialBLO ? initialAuthStep : 'login'
  );
  const [mobile, setMobile] = useState('');
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [currentBLO, setCurrentBLO] = useState<BLOAccount | null>(initialBLO);
  const [error, setError] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);

  const [editForm, setEditForm] = useState<BLOAccount | null>(initialBLO);
  const [confirmAccountNumber, setConfirmAccountNumber] = useState(
    initialBLO ? normalizeAccountNumber(initialBLO.Account_Number) : ''
  );
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [stagedBank, setStagedBank] = useState<Bank | null>(null);
  const [stagedBranch, setStagedBranch] = useState<BankBranch | null>(null);
  const [feedback, setFeedback] = useState('');

  const lastSearchedIFSC = useRef<string>(initialBLO?.IFSC_Code || '');
  const isVerified = currentBLO?.Verified === 'yes';

  useEffect(() => {
    if (editForm?.IFSC_Code && editForm.IFSC_Code.length === 11 && editForm.IFSC_Code !== lastSearchedIFSC.current) {
      handleIFSCSearch();
    } else if (editForm?.IFSC_Code && editForm.IFSC_Code.length < 11) {
      setFeedback('');
    }
  }, [editForm?.IFSC_Code]);

  const navigateAuthStep = (step: 'login' | 'change-pin' | 'dashboard' | 'edit') => {
    setIsPreviewOpen(false);
    setAuthStep(step);
    window.history.pushState({ view: 'blo', authStep: step }, '', `#blo-${step}`);
  };

  const openPreviewModal = () => {
    setIsPreviewOpen(true);
    window.history.pushState({ view: 'blo', authStep: 'edit', modal: 'preview' }, '', '#blo-preview');
  };

  const closePreviewModal = () => {
    setIsPreviewOpen(false);
    if (window.history.state?.modal === 'preview') {
      window.history.back();
    }
  };

  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      const histState = event.state;
      if (histState?.modal === 'preview') {
        setIsPreviewOpen(true);
        return;
      }
      setIsPreviewOpen(false);
      if (histState?.view === 'blo' && histState?.authStep) {
        const targetStep = histState.authStep as 'login' | 'change-pin' | 'dashboard' | 'edit';
        if (targetStep === 'login') {
          setCurrentBLO(null);
          setAuthStep('login');
        } else if (currentBLO) {
          setAuthStep(targetStep);
        }
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [currentBLO]);

  const handleLogin = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const blo = accounts.find(a => String(a.Mobile).trim() === mobile.trim());

    if (!blo) {
      setError('Mobile number not found in our records.');
      return;
    }

    const storedPin = (blo.Secret_PIN || '123456').trim();
    if (storedPin === pin.trim()) {
      const normalizedGender = (blo.Gender === 'Male' || blo.Gender === 'Female' || blo.Gender === 'Other')
        ? blo.Gender
        : 'Male';
      const cleanAcct = normalizeAccountNumber(blo.Account_Number);
      const finalBlo = { ...blo, Gender: normalizedGender, Account_Number: cleanAcct };

      setCurrentBLO(finalBlo);
      setEditForm(finalBlo);
      setConfirmAccountNumber(cleanAcct);
      lastSearchedIFSC.current = finalBlo.IFSC_Code || '';

      if (storedPin === '123456' && blo.PIN_Changed !== 'yes') {
        navigateAuthStep('change-pin');
      } else {
        navigateAuthStep('dashboard');
      }
    } else {
      setError('Invalid Security PIN.');
    }
  };

  const handleChangePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pin === '123456') {
      setError('You must choose a PIN other than the default 123456.');
      return;
    }
    if (pin.length < 4) {
      setError('PIN must be at least 4 digits.');
      return;
    }

    if (currentBLO) {
      setIsProcessing(true);
      try {
        const updated = { ...currentBLO, Secret_PIN: pin, PIN_Changed: 'yes' as const };
        const success = await onUpdateAccount(updated, 'blo');
        if (success) {
          setCurrentBLO(updated);
          setEditForm(updated);
          navigateAuthStep('dashboard');
          showToast('PIN updated successfully. Welcome!', 'success');
        }
      } catch {
        setError('Failed to update PIN. Please try again.');
      } finally {
        setIsProcessing(false);
      }
    }
  };

  const handleIFSCSearch = async () => {
    if (!editForm?.IFSC_Code || editForm.IFSC_Code.length !== 11) return;

    const ifscToSearch = editForm.IFSC_Code.toUpperCase();
    lastSearchedIFSC.current = ifscToSearch;

    setIsSearching(true);
    setFeedback('');
    setStagedBank(null);
    setStagedBranch(null);

    const localBranch = branches.find(br => br.IFSC_Code.toUpperCase() === ifscToSearch);
    if (localBranch) {
      setEditForm(prev => prev ? ({
        ...prev,
        Bank_ID: localBranch.Bank_ID,
        Branch_ID: localBranch.Branch_ID
      }) : null);
      setStagedBranch(localBranch);
      setFeedback('Success: Branch found in records!');
      setIsSearching(false);
      return;
    }

    const res = await searchIFSC(ifscToSearch);
    if (res) {
      const normalizedBankName = res.bankName.trim().toUpperCase();
      const bank = banks.find(b => b.Bank_Name.toUpperCase() === normalizedBankName);

      let targetBankId = '';
      let newBankObj: Bank | null = null;

      if (bank) {
        targetBankId = bank.Bank_ID;
      } else {
        const bankNums = banks.map(b => {
          const match = b.Bank_ID.match(/\d+/);
          return match ? parseInt(match[0]) : 0;
        });
        const nextBankNum = bankNums.length > 0 ? Math.max(...bankNums) + 1 : 1;
        targetBankId = `B_${nextBankNum}`;

        newBankObj = {
          Bank_ID: targetBankId,
          Bank_Name: res.bankName.toUpperCase(),
          T_STMP_ADD: new Date().toISOString(),
          T_STMP_UPD: new Date().toISOString()
        };
      }

      const branchNums = branches.map(br => {
        const match = br.Branch_ID.match(/\d+/);
        return match ? parseInt(match[0]) : 0;
      });
      const nextBranchNum = branchNums.length > 0 ? Math.max(...branchNums) + 1 : 1;
      const targetBranchId = `BR_${nextBranchNum}`;

      const newBranchObj: BankBranch = {
        Branch_ID: targetBranchId,
        Branch_Name: res.branchName.toUpperCase(),
        IFSC_Code: res.ifsc.toUpperCase(),
        Bank_ID: targetBankId,
        T_STMP_ADD: new Date().toISOString(),
        T_STMP_UPD: new Date().toISOString()
      };

      setEditForm(prev => prev ? ({
        ...prev,
        Bank_ID: targetBankId,
        Branch_ID: targetBranchId
      }) : null);

      if (newBankObj) setStagedBank(newBankObj);
      setStagedBranch(newBranchObj);
      setFeedback('Success: New details fetched!');
    } else {
      setFeedback('Error: IFSC code is wrong.');
    }
    setIsSearching(false);
  };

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

  const accountNumbersMatch = editForm
    ? normalizeAccountNumber(editForm.Account_Number) === normalizeAccountNumber(confirmAccountNumber)
    : false;

  const hasAccountMismatch = Boolean(editForm?.Account_Number || confirmAccountNumber) && !accountNumbersMatch;

  const formDuplicates = useMemo(() => {
    if (!editForm) return [];
    return getDuplicateMatches(duplicateAccountMap, editForm.Account_Number, 'blo', editForm.BLO_ID);
  }, [duplicateAccountMap, editForm?.Account_Number, editForm?.BLO_ID]);

  const handleSaveAccount = async () => {
    if (!editForm || !currentBLO) return;

    if (!editForm.IFSC_Code || editForm.IFSC_Code.length !== 11) {
      showToast("A valid 11-digit IFSC Code is mandatory.", "warning");
      return;
    }

    if (feedback.includes('Error') || (!stagedBranch && !branches.find(br => br.IFSC_Code === editForm.IFSC_Code))) {
      showToast("Cannot save: The entered IFSC code is wrong or not found.", "error");
      return;
    }

    if (!editForm.Account_Number || editForm.Account_Number.length < 5) {
      showToast("A valid Account Number is mandatory.", "warning");
      return;
    }

    if (!accountNumbersMatch) {
      showToast("Account Number and Re-entered Account Number do not match.", "error");
      return;
    }

    if (!editForm.Account_Passbook_Doc) {
      showToast("A copy of the Bank Passbook is mandatory.", "warning");
      return;
    }

    if (formDuplicates.length > 0) {
      showToast(
        `Warning: This account number matches ${formDuplicates.length} other record(s).`,
        "warning",
        5000
      );
    }

    setIsProcessing(true);
    try {
      const finalPayload = {
        ...editForm,
        Secret_PIN: currentBLO.Secret_PIN,
        PIN_Changed: currentBLO.PIN_Changed
      };

      const success = await onUpdateAccount(finalPayload, 'blo', stagedBank || undefined, stagedBranch || undefined);
      if (success) {
        setCurrentBLO(finalPayload);
        setEditForm(finalPayload);
        setConfirmAccountNumber(normalizeAccountNumber(finalPayload.Account_Number));
        if (window.history.state?.authStep === 'edit') {
          window.history.back();
        } else {
          setAuthStep('dashboard');
        }
      }
    } catch {
      showToast('Error saving record. Please try again.', 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  const renderDocumentPreview = (doc: string) => {
    if (!doc) return null;

    const isDrive = doc.includes('drive.google.com');
    const isPdf = doc.startsWith('data:application/pdf') || /\.pdf(\?|$)/i.test(doc);
    const isImage =
      doc.startsWith('data:image') ||
      (!isDrive && !isPdf && /\.(jpg|jpeg|png|webp|gif|bmp|svg)(\?|$)/i.test(doc));

    if (isImage) {
      return (
        <button
          type="button"
          onClick={openPreviewModal}
          className="btn p-0 border-0 w-100 position-relative rounded overflow-hidden bg-light"
          aria-label="Open passbook in full-screen viewer"
        >
          <img
            src={doc}
            className="img-fluid w-100 d-block"
            alt="Passbook Preview"
            style={{ maxHeight: '220px', objectFit: 'cover' }}
          />
          <span
            className="position-absolute bottom-0 end-0 m-2 badge bg-dark bg-opacity-75 px-3 py-2 rounded-pill d-inline-flex align-items-center gap-1"
            style={{ fontSize: '0.75rem' }}
          >
            <i className="bi bi-arrows-fullscreen"></i>
            Zoom / Rotate
          </span>
        </button>
      );
    }

    if (isDrive || isPdf) {
      const previewUrl = isDrive ? getDrivePreviewUrl(doc) : doc;
      return (
        <div className="position-relative rounded overflow-hidden bg-light border">
          <div className="ratio ratio-4x3" style={{ pointerEvents: 'none' }}>
            <iframe src={previewUrl} title="Passbook Preview" className="border-0"></iframe>
          </div>
          <button
            type="button"
            onClick={openPreviewModal}
            className="position-absolute top-0 start-0 w-100 h-100 border-0 bg-transparent d-flex align-items-end justify-content-center pb-3"
            aria-label="Open passbook in full-screen viewer"
          >
            <span className="badge bg-dark bg-opacity-75 shadow px-3 py-2 rounded-pill d-inline-flex align-items-center gap-2">
              <i className="bi bi-arrows-fullscreen"></i>
              Tap to View Full Screen (Zoom &amp; Rotate)
            </span>
          </button>
        </div>
      );
    }

    if (doc.startsWith('http')) {
      return (
        <button
          type="button"
          onClick={openPreviewModal}
          className="btn btn-light border w-100 p-4 text-center"
        >
          <i className="bi bi-file-earmark-text fs-1 text-primary d-block mb-2"></i>
          <div className="small fw-semibold text-dark">Document link on record</div>
          <div className="extra-small text-primary mt-1">
            <i className="bi bi-arrows-fullscreen me-1"></i>Tap to open full-screen viewer
          </div>
        </button>
      );
    }

    return (
      <div className="p-2 text-center text-muted border rounded bg-light small">
        Preview unavailable for this format.
      </div>
    );
  };

  if (isProcessing) {
    return (
      <div className="container-fluid min-vh-100 bg-white d-flex flex-column align-items-center justify-content-center text-center">
        <div className="spinner-grow text-primary mb-4" style={{ width: '3rem', height: '3rem' }} role="status"></div>
        <h4 className="fw-bold">Processing Request</h4>
        <p className="text-muted">Communicating with secure cloud database...</p>
      </div>
    );
  }

  if (authStep === 'login') {
    return (
      <div className="container-fluid min-vh-100 auth-canvas p-3 d-flex flex-column align-items-center justify-content-center">
        <div className="card border shadow-lg w-100 rounded-4 animate-fade-in" style={{ maxWidth: '410px' }}>
          <div className="card-body p-4 p-sm-5">
            <div className="text-center mb-4">
              <div
                className="rounded-4 d-inline-flex align-items-center justify-content-center mb-3 text-white shadow-sm"
                style={{ width: '52px', height: '52px', background: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)' }}
              >
                <i className="bi bi-shield-check fs-4"></i>
              </div>
              <h4 className="fw-bold mb-1" style={{ letterSpacing: '-0.02em' }}>Account Portal</h4>
              <p className="text-muted small mb-0">BLO mobile bank entry login</p>
            </div>

            <div
              className="d-flex gap-1 w-100 mb-4 p-1 bg-light border rounded-3"
              role="tablist"
              aria-label="Login type"
            >
              <button
                type="button"
                role="tab"
                aria-selected={false}
                onClick={() => (onSwitchToOfficerLogin ? onSwitchToOfficerLogin() : onLogout())}
                className="btn btn-sm flex-fill py-2 rounded-2 fw-semibold border-0 text-secondary bg-transparent"
              >
                <i className="bi bi-person-badge me-1"></i>
                Officer
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={true}
                className="btn btn-sm flex-fill py-2 rounded-2 fw-semibold border-0 btn-primary shadow-sm"
              >
                <i className="bi bi-phone me-1"></i>
                BLO
              </button>
            </div>

            <form onSubmit={handleLogin}>
              {error && (
                <div className="alert alert-danger py-2 px-3 small d-flex align-items-center gap-2 mb-3 rounded-3">
                  <i className="bi bi-exclamation-circle-fill flex-shrink-0"></i>
                  <span>{error}</span>
                </div>
              )}
              <div className="mb-3">
                <label className="form-label small fw-semibold text-secondary">Registered Mobile Number</label>
                <div className="input-group">
                  <span className="input-group-text bg-light border-end-0 text-muted">
                    <i className="bi bi-phone"></i>
                  </span>
                  <input
                    type="tel"
                    inputMode="numeric"
                    className="form-control border-start-0 ps-1"
                    value={mobile}
                    onChange={e => setMobile(e.target.value.replace(/\D/g, ''))}
                    placeholder="Enter Mobile Number"
                    required
                  />
                </div>
              </div>
              <div className="mb-4">
                <label className="form-label small fw-semibold text-secondary">
                  Secret PIN <span className="text-muted fw-normal">(Default: 123456)</span>
                </label>
                <div className="input-group">
                  <span className="input-group-text bg-light border-end-0 text-muted">
                    <i className="bi bi-key"></i>
                  </span>
                  <input
                    type={showPin ? 'text' : 'password'}
                    className="form-control border-start-0 border-end-0 text-center fw-semibold font-monospace"
                    style={{ letterSpacing: showPin ? 'normal' : '0.35rem' }}
                    value={pin}
                    onChange={e => setPin(e.target.value)}
                    placeholder="••••••"
                    required
                  />
                  <button
                    className="btn btn-light border border-start-0 text-muted"
                    type="button"
                    onClick={() => setShowPin(!showPin)}
                    aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
                  >
                    <i className={`bi bi-eye${showPin ? '-slash' : ''}`}></i>
                  </button>
                </div>
              </div>
              <button type="submit" className="btn btn-primary w-100 py-2 fw-semibold shadow-sm">
                Sign In as BLO
              </button>
            </form>

            <div className="text-center text-muted mt-4 pt-3 border-top" style={{ fontSize: '0.73rem' }}>
              <i className="bi bi-building me-1"></i>
              District Election Office, Balodabazar
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (authStep === 'change-pin') {
    return (
      <div className="container-fluid min-vh-100 panel-gradient-primary p-3 d-flex flex-column align-items-center justify-content-center">
        <div className="card w-100 border-0 shadow-lg rounded-4 p-4 animate-fade-in" style={{ maxWidth: '400px' }}>
          <div className="text-center mb-4">
            <div className="d-inline-flex align-items-center justify-content-center rounded-circle bg-warning-subtle text-warning-emphasis mb-3" style={{ width: '58px', height: '58px' }}>
              <i className="bi bi-shield-lock-fill fs-3"></i>
            </div>
            <h4 className="fw-bold mb-1">Create New PIN</h4>
            <p className="text-muted small mb-0">For security, please set a personal 4–6 digit PIN.</p>
          </div>
          <form onSubmit={handleChangePin}>
            {error && (
              <div className="alert alert-danger py-2 px-3 small d-flex align-items-center gap-2 mb-3 rounded-3">
                <i className="bi bi-exclamation-circle-fill flex-shrink-0"></i>
                <span>{error}</span>
              </div>
            )}
            <div className="mb-4 text-center">
              <div className="input-group input-group-lg">
                <input
                  type={showPin ? "text" : "password"}
                  autoFocus
                  className="form-control border-end-0 text-center fs-2 fw-bold font-monospace bg-light"
                  style={{ letterSpacing: showPin ? 'normal' : '0.6rem' }}
                  maxLength={6}
                  value={pin}
                  onChange={e => setPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="0000"
                  required
                />
                <button
                  className="btn btn-light border border-start-0 text-muted"
                  type="button"
                  onClick={() => setShowPin(!showPin)}
                  aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
                >
                  <i className={`bi bi-eye${showPin ? '-slash' : ''} fs-5`}></i>
                </button>
              </div>
            </div>
            <button type="submit" className="btn btn-primary btn-lg w-100 py-3 fw-bold shadow-sm">UPDATE PIN</button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-vh-100 d-flex flex-column" style={{ backgroundColor: 'var(--brand-canvas)' }}>
      <header className="panel-gradient-primary text-white px-3 py-3 shadow-sm flex-shrink-0">
        <div className="mx-auto d-flex justify-content-between align-items-center" style={{ maxWidth: '640px' }}>
          <div className="d-flex align-items-center gap-2">
            <div
              className="rounded-3 d-flex align-items-center justify-content-center"
              style={{ width: '36px', height: '36px', backgroundColor: 'rgba(255,255,255,0.16)' }}
            >
              <i className="bi bi-person-fill fs-5"></i>
            </div>
            <div>
              <div className="opacity-75 fw-semibold" style={{ fontSize: '0.65rem', letterSpacing: '0.06em' }}>BLO MOBILE PORTAL</div>
              <div className="fw-bold lh-sm">{currentBLO?.BLO_Name}</div>
            </div>
          </div>
          <button onClick={onLogout} className="btn btn-sm btn-light rounded-pill px-3 fw-semibold shadow-sm">
            <i className="bi bi-box-arrow-right me-1"></i>Logout
          </button>
        </div>
      </header>

      <div className="flex-grow-1 overflow-auto p-3">
        <div className="mx-auto" style={{ maxWidth: '640px' }}>
          {authStep === 'dashboard' ? (
            <div className="animate-fade-in">
              <div className="card p-3 p-sm-4 mb-3">
                <div className="d-flex align-items-center gap-3">
                  <div className="bg-primary-subtle text-primary p-3 rounded-4 d-flex align-items-center justify-content-center">
                    <i className="bi bi-geo-alt-fill fs-3"></i>
                  </div>
                  <div>
                    <div className="extra-small text-muted fw-bold text-uppercase" style={{ letterSpacing: '0.05em' }}>Assigned Polling Area</div>
                    <div className="fw-bold fs-5 text-dark">Part {currentBLO?.Part_No}</div>
                    <div className="small text-secondary">{currentBLO?.AC_Name}</div>
                  </div>
                </div>
              </div>

              <div className="row g-3 mb-4">
                <div className="col-6">
                  <div className="card p-3 text-center h-100">
                    <div className={`rounded-circle d-inline-flex align-items-center justify-content-center mx-auto mb-2 ${isVerified ? 'bg-success-subtle text-success' : 'bg-warning-subtle text-warning-emphasis'}`} style={{ width: '48px', height: '48px' }}>
                      <i className={`bi bi-${isVerified ? 'patch-check-fill' : 'clock-history'} fs-4`}></i>
                    </div>
                    <div className="extra-small text-muted fw-bold text-uppercase" style={{ letterSpacing: '0.04em' }}>Verification</div>
                    <div className="fw-bold small mt-1">
                      {isVerified ? 'Verified' : 'Pending'}
                    </div>
                    {!isVerified && <div className="extra-small text-muted mt-1" style={{ fontSize: '0.68rem', lineHeight: '1.25' }}>Done by tehsil office</div>}
                  </div>
                </div>
                <div className="col-6">
                  <div className="card p-3 text-center h-100">
                    <div className={`rounded-circle d-inline-flex align-items-center justify-content-center mx-auto mb-2 ${currentBLO?.Account_Number ? 'bg-info-subtle text-info-emphasis' : 'bg-light text-secondary'}`} style={{ width: '48px', height: '48px' }}>
                      <i className={`bi bi-${currentBLO?.Account_Number ? 'credit-card-fill' : 'plus-circle'} fs-4`}></i>
                    </div>
                    <div className="extra-small text-muted fw-bold text-uppercase" style={{ letterSpacing: '0.04em' }}>Bank Account</div>
                    <div className="fw-bold small mt-1">{currentBLO?.Account_Number ? 'Details Saved' : 'Not Added'}</div>
                    {currentBLO?.Account_Number && (
                      <div className="extra-small text-muted font-monospace mt-1">
                        •••• {normalizeAccountNumber(currentBLO.Account_Number).slice(-4)}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="d-grid">
                <button onClick={() => navigateAuthStep('edit')} className="btn btn-primary btn-lg rounded-pill py-3 shadow fw-bold">
                  <i className={`bi bi-${isVerified ? 'eye' : 'pencil-square'} me-2`}></i>
                  {isVerified ? 'VIEW ACCOUNT DETAILS' : (currentBLO?.Account_Number ? 'UPDATE ACCOUNT DETAILS' : 'ADD BANK ACCOUNT')}
                </button>
              </div>
            </div>
          ) : (
            <div className="animate-fade-in pb-5 mb-5">
              <div className="d-flex align-items-center justify-content-between mb-3">
                <h5 className="fw-bold mb-0">{isVerified ? 'View Account Record' : 'Bank Account Details'}</h5>
                <span className={`badge rounded-pill px-3 py-2 ${isVerified ? 'bg-success-subtle text-success' : 'bg-warning-subtle text-warning-emphasis'}`}>
                  <span className={`status-dot ${isVerified ? 'bg-success' : 'bg-warning'}`}></span>
                  {isVerified ? 'Verified' : 'Editable'}
                </span>
              </div>

              <div className="card p-3 p-sm-4 mb-3">
                <div className="mb-3">
                  <label className="form-label small fw-semibold text-secondary">Full Name <span className="text-danger">*</span></label>
                  <input disabled={isVerified} type="text" className="form-control" value={editForm?.BLO_Name || ''} onChange={e => setEditForm(prev => prev ? ({ ...prev, BLO_Name: e.target.value }) : null)} required />
                </div>

                <div className="mb-0">
                  <label className="form-label small fw-semibold text-secondary">Gender <span className="text-danger">*</span></label>
                  <select disabled={isVerified} className="form-select" value={editForm?.Gender} onChange={e => setEditForm(prev => prev ? ({ ...prev, Gender: e.target.value as 'Male' | 'Female' | 'Other' }) : null)} required>
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
              </div>

              <div className="card p-3 p-sm-4 mb-3">
                <div className="mb-3">
                  <label className="form-label small fw-semibold text-secondary">IFSC Code <span className="text-danger">*</span></label>
                  <div className="input-group">
                    <input disabled={isVerified} type="text" className="form-control fw-semibold text-uppercase font-monospace" placeholder="Enter 11-digit IFSC" maxLength={11} value={editForm?.IFSC_Code} onChange={e => setEditForm(prev => prev ? ({ ...prev, IFSC_Code: e.target.value.toUpperCase().trim() }) : null)} required />
                    <button onClick={handleIFSCSearch} className="btn btn-dark px-3" disabled={isSearching || isVerified}>
                      {isSearching ? <i className="bi bi-arrow-repeat spin"></i> : 'FETCH'}
                    </button>
                  </div>
                  {feedback && <div className={`extra-small mt-1 fw-semibold ${feedback.includes('Error') ? 'text-danger' : 'text-primary'}`}>{feedback}</div>}
                  {(stagedBranch || editForm?.Branch_ID) && (
                    <div className="mt-2 p-2 px-3 bg-light border rounded-3 extra-small">
                      <div className="fw-bold text-dark">{banks.find(b => b.Bank_ID === editForm?.Bank_ID)?.Bank_Name || stagedBank?.Bank_Name || 'Bank Found'}</div>
                      <div className="text-muted">{stagedBranch?.Branch_Name || branches.find(br => br.Branch_ID === editForm?.Branch_ID)?.Branch_Name || ''}</div>
                    </div>
                  )}
                </div>

                <div className="mb-3">
                  <label className="form-label small fw-semibold text-secondary">Account Number <span className="text-danger">*</span></label>
                  <input disabled={isVerified} type="text" inputMode="numeric" className="form-control font-monospace fw-semibold" value={editForm?.Account_Number || ''} onChange={e => setEditForm(prev => prev ? ({ ...prev, Account_Number: e.target.value.replace(/\D/g, '') }) : null)} placeholder="Enter Account Number" required />
                </div>

                {!isVerified && (
                  <div className="mb-0">
                    <label className="form-label small fw-semibold text-secondary">Re-enter Account Number <span className="text-danger">*</span></label>
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      onPaste={e => e.preventDefault()}
                      className={`form-control font-monospace fw-semibold ${hasAccountMismatch ? 'is-invalid' : (editForm?.Account_Number && accountNumbersMatch ? 'is-valid' : '')}`}
                      value={confirmAccountNumber}
                      onChange={e => setConfirmAccountNumber(e.target.value.replace(/\D/g, ''))}
                      placeholder="Re-enter to confirm"
                      required
                    />
                    {hasAccountMismatch && <div className="invalid-feedback d-block small fw-semibold">Account numbers do not match.</div>}
                    {!hasAccountMismatch && editForm?.Account_Number && accountNumbersMatch && (
                      <div className="valid-feedback d-block small fw-semibold">Account numbers match.</div>
                    )}
                  </div>
                )}

                {formDuplicates.length > 0 && (
                  <div className="alert alert-warning small py-2 mt-3 mb-0 rounded-3">
                    <i className="bi bi-exclamation-triangle-fill me-1"></i>
                    <strong>Duplicate A/C Warning:</strong> Matches {formDuplicates.length} other record(s) ({formDuplicates.slice(0, 2).map(d => `${CATEGORY_LABELS[d.category]} ${formatUnitCode(d.account, d.category)}`).join(', ')}).
                  </div>
                )}
              </div>

              <div className="card p-3 p-sm-4 mb-4">
                <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                  <label className="form-label small fw-semibold text-secondary mb-0">Passbook Copy (Max 4MB) <span className="text-danger">*</span></label>
                  {editForm?.Account_Passbook_Doc && (
                    <div className="d-flex gap-2">
                      <button
                        type="button"
                        onClick={openPreviewModal}
                        className="btn btn-primary btn-sm py-1 px-2"
                      >
                        <i className="bi bi-arrows-fullscreen me-1"></i>Full Screen
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const opened = openDocumentInNewTab(editForm.Account_Passbook_Doc);
                          if (!opened) showToast('Unable to open document preview.', 'error');
                        }}
                        className="btn btn-outline-primary btn-sm py-1 px-2"
                      >
                        <i className="bi bi-box-arrow-up-right me-1"></i>Open
                      </button>
                    </div>
                  )}
                </div>
                {!isVerified && <input type="file" className="form-control mb-2" accept="image/*,.pdf" onChange={handleFileChange} required={!editForm?.Account_Passbook_Doc} />}
                {editForm?.Account_Passbook_Doc && (
                  <div className="rounded-3 border bg-light p-2">
                    {renderDocumentPreview(editForm.Account_Passbook_Doc)}
                  </div>
                )}
              </div>

              {isPreviewOpen && editForm?.Account_Passbook_Doc && (
                <PassbookPreviewModal
                  docUrl={editForm.Account_Passbook_Doc}
                  title={`Passbook - ${editForm.BLO_Name || 'BLO'}`}
                  onClose={closePreviewModal}
                  onOpenError={() => showToast('Unable to open document preview.', 'error')}
                />
              )}

              <div
                className="fixed-bottom p-3 border-top shadow-lg"
                style={{ backgroundColor: 'rgba(255, 255, 255, 0.94)', backdropFilter: 'blur(10px)' }}
              >
                <div className="mx-auto d-flex gap-2" style={{ maxWidth: '640px' }}>
                  <button onClick={() => {
                    if (window.history.state?.authStep === 'edit') {
                      window.history.back();
                    } else {
                      setAuthStep('dashboard');
                    }
                  }} className={`btn btn-outline-secondary ${isVerified ? 'w-100' : 'flex-fill'} py-2 fw-semibold`}>
                    {isVerified ? 'BACK TO DASHBOARD' : 'CANCEL'}
                  </button>
                  {!isVerified && (
                    <button
                      onClick={handleSaveAccount}
                      disabled={hasAccountMismatch}
                      className="btn btn-primary flex-fill py-2 fw-bold shadow-sm"
                    >
                      <i className="bi bi-check2-circle me-1"></i>
                      SAVE DETAILS
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default BLOApp;