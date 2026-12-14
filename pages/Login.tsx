import React, { useState } from 'react';
import { User } from '../types';

interface LoginProps {
  users: User[];
  onLogin: (user: User) => void;
  onEnterBLOApp: () => void;
}

const Login: React.FC<LoginProps> = ({ users, onLogin, onEnterBLOApp }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const user = users.find(u => u.User_Name === username && u.Password === password);
    if (user) {
      onLogin(user);
    } else {
      setError('Invalid credentials. Please try again.');
    }
  };

  return (
    <div className="container-fluid min-vh-100 d-flex align-items-center justify-content-center bg-light p-3">
      <div className="card border shadow-sm w-100 rounded-4" style={{ maxWidth: '390px' }}>
        <div className="card-body p-4">
          <div className="text-center mb-4">
            <h4 className="fw-bold mb-1">Account Portal</h4>
            <p className="text-muted small mb-0">Sign in to manage account records</p>
          </div>

          <form onSubmit={handleSubmit}>
            {error && <div className="alert alert-danger py-2 small text-center mb-3">{error}</div>}
            <div className="mb-3">
              <label htmlFor="loginUser" className="form-label small fw-semibold">User ID</label>
              <input
                type="text"
                id="loginUser"
                className="form-control"
                placeholder="Enter User ID"
                value={username}
                onChange={e => setUsername(e.target.value)}
                required
              />
            </div>
            <div className="mb-4">
              <label htmlFor="loginPassword" className="form-label small fw-semibold">Password</label>
              <input
                type="password"
                id="loginPassword"
                className="form-control"
                placeholder="Enter Password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                required
              />
            </div>
            <button type="submit" className="btn btn-primary w-100 py-2 fw-semibold">
              Sign In
            </button>
          </form>

          <div className="d-flex align-items-center my-3">
            <hr className="flex-grow-1 m-0" />
            <span className="px-2 text-muted small">or</span>
            <hr className="flex-grow-1 m-0" />
          </div>

          <button type="button" onClick={onEnterBLOApp} className="btn btn-outline-primary w-100 py-2 fw-semibold">
            <i className="bi bi-phone me-2"></i>
            BLO Mobile App
          </button>

          <p className="text-center text-muted mb-0 mt-4" style={{ fontSize: '0.75rem' }}>
            District Election Office, Balodabazar
          </p>
        </div>
      </div>
    </div>
  );
};

export default Login;