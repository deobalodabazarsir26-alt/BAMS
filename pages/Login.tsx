import React, { useState } from 'react';
import { BLOAccount, User } from '../types';
import { normalizeAccountNumber } from '../utils/accountHelpers';

interface LoginProps {
  users: User[];
  accounts: BLOAccount[];
  onLogin: (user: User) => void;
  onBLOLogin: (blo: BLOAccount, needsPinChange: boolean) => void;
}

const Login: React.FC<LoginProps> = ({ users, accounts, onLogin, onBLOLogin }) => {
  const [loginMode, setLoginMode] = useState<'officer' | 'blo'>('officer');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [mobile, setMobile] = useState('');
  const [pin, setPin] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState('');

  const switchMode = (mode: 'officer' | 'blo') => {
    setLoginMode(mode);
    setError('');
  };

  const handleOfficerSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const user = users.find(u => u.User_Name === username && u.Password === password);
    if (user) {
      onLogin(user);
    } else {
      setError('Invalid credentials. Please try again.');
    }
  };

  const handleBLOSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const blo = accounts.find(a => String(a.Mobile).trim() === mobile.trim());
    if (!blo) {
      setError('Mobile number not found in our records.');
      return;
    }

    const storedPin = (blo.Secret_PIN || '123456').trim();
    if (storedPin !== pin.trim()) {
      setError('Invalid Security PIN.');
      return;
    }

    const normalizedGender = (blo.Gender === 'Male' || blo.Gender === 'Female' || blo.Gender === 'Other')
      ? blo.Gender
      : 'Male';
    const cleanAcct = normalizeAccountNumber(blo.Account_Number);
    const finalBlo: BLOAccount = { ...blo, Gender: normalizedGender, Account_Number: cleanAcct };
    const needsPinChange = storedPin === '123456' && blo.PIN_Changed !== 'yes';

    onBLOLogin(finalBlo, needsPinChange);
  };

  return (
    <div className="container-fluid min-vh-100 d-flex align-items-center justify-content-center auth-canvas p-3">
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
            <p className="text-muted small mb-0">
              {loginMode === 'officer' ? 'Sign in to manage account records' : 'BLO mobile bank entry login'}
            </p>
          </div>

          <div
            className="d-flex gap-1 w-100 mb-4 p-1 bg-light border rounded-3"
            role="tablist"
            aria-label="Login type"
          >
            <button
              type="button"
              role="tab"
              aria-selected={loginMode === 'officer'}
              onClick={() => switchMode('officer')}
              className={`btn btn-sm flex-fill py-2 rounded-2 fw-semibold border-0 ${
                loginMode === 'officer' ? 'btn-primary shadow-sm' : 'text-secondary bg-transparent'
              }`}
            >
              <i className="bi bi-person-badge me-1"></i>
              Officer
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={loginMode === 'blo'}
              onClick={() => switchMode('blo')}
              className={`btn btn-sm flex-fill py-2 rounded-2 fw-semibold border-0 ${
                loginMode === 'blo' ? 'btn-primary shadow-sm' : 'text-secondary bg-transparent'
              }`}
            >
              <i className="bi bi-phone me-1"></i>
              BLO
            </button>
          </div>

          {error && (
            <div className="alert alert-danger py-2 px-3 small d-flex align-items-center gap-2 mb-3 rounded-3">
              <i className="bi bi-exclamation-circle-fill flex-shrink-0"></i>
              <span>{error}</span>
            </div>
          )}

          {loginMode === 'officer' ? (
            <form onSubmit={handleOfficerSubmit}>
              <div className="mb-3">
                <label htmlFor="loginUser" className="form-label small fw-semibold text-secondary">User ID</label>
                <div className="input-group">
                  <span className="input-group-text bg-light border-end-0 text-muted">
                    <i className="bi bi-person"></i>
                  </span>
                  <input
                    type="text"
                    id="loginUser"
                    className="form-control border-start-0 ps-1"
                    placeholder="Enter User ID"
                    value={username}
                    onChange={e => setUsername(e.target.value)}
                    required
                  />
                </div>
              </div>
              <div className="mb-4">
                <label htmlFor="loginPassword" className="form-label small fw-semibold text-secondary">Password</label>
                <div className="input-group">
                  <span className="input-group-text bg-light border-end-0 text-muted">
                    <i className="bi bi-lock"></i>
                  </span>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    id="loginPassword"
                    className="form-control border-start-0 border-end-0 ps-1"
                    placeholder="Enter Password"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    required
                  />
                  <button
                    className="btn btn-light border border-start-0 text-muted"
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    <i className={`bi bi-eye${showPassword ? '-slash' : ''}`}></i>
                  </button>
                </div>
              </div>
              <button type="submit" className="btn btn-primary w-100 py-2 fw-semibold shadow-sm">
                Sign In as Officer
              </button>
            </form>
          ) : (
            <form onSubmit={handleBLOSubmit}>
              <div className="mb-3">
                <label htmlFor="loginMobile" className="form-label small fw-semibold text-secondary">Registered Mobile Number</label>
                <div className="input-group">
                  <span className="input-group-text bg-light border-end-0 text-muted">
                    <i className="bi bi-phone"></i>
                  </span>
                  <input
                    type="tel"
                    id="loginMobile"
                    inputMode="numeric"
                    className="form-control border-start-0 ps-1"
                    placeholder="Enter Mobile Number"
                    value={mobile}
                    onChange={e => setMobile(e.target.value.replace(/\D/g, ''))}
                    required
                  />
                </div>
              </div>
              <div className="mb-4">
                <label htmlFor="loginPin" className="form-label small fw-semibold text-secondary">
                  Secret PIN <span className="text-muted fw-normal">(Default: 123456)</span>
                </label>
                <div className="input-group">
                  <span className="input-group-text bg-light border-end-0 text-muted">
                    <i className="bi bi-key"></i>
                  </span>
                  <input
                    type={showPin ? 'text' : 'password'}
                    id="loginPin"
                    className="form-control border-start-0 border-end-0 text-center fw-semibold font-monospace"
                    style={{ letterSpacing: showPin ? 'normal' : '0.35rem' }}
                    placeholder="••••••"
                    value={pin}
                    onChange={e => setPin(e.target.value)}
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
          )}

          <div className="text-center text-muted mt-4 pt-3 border-top" style={{ fontSize: '0.73rem' }}>
            <i className="bi bi-building me-1"></i>
            District Election Office, Balodabazar
          </div>
        </div>
      </div>
    </div>
  );
};

export default Login;