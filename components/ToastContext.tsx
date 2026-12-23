import React, { createContext, useContext, useState, useCallback } from 'react';

export type ToastType = 'success' | 'error' | 'warning' | 'info';

interface ToastItem {
  id: number;
  message: string;
  type: ToastType;
}

interface ToastContextValue {
  showToast: (message: string, type?: ToastType, durationMs?: number) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

let nextToastId = 1;

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismissToast = useCallback((id: number) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, type: ToastType = 'info', durationMs = 4500) => {
      const id = nextToastId++;
      setToasts(prev => [...prev.slice(-4), { id, message, type }]);
      if (durationMs > 0) {
        window.setTimeout(() => dismissToast(id), durationMs);
      }
    },
    [dismissToast]
  );

  const styleMap: Record<ToastType, { bg: string; icon: string; title: string }> = {
    success: { bg: 'bg-success text-white', icon: 'bi-check-circle-fill', title: 'Success' },
    error: { bg: 'bg-danger text-white', icon: 'bi-exclamation-triangle-fill', title: 'Error' },
    warning: { bg: 'bg-warning text-dark', icon: 'bi-exclamation-circle-fill', title: 'Warning' },
    info: { bg: 'bg-primary text-white', icon: 'bi-info-circle-fill', title: 'Notice' }
  };

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div
        className="position-fixed top-0 end-0 p-3 d-flex flex-column gap-2"
        style={{ zIndex: 2000, maxWidth: '380px', width: '100%', pointerEvents: 'none' }}
        aria-live="polite"
        aria-atomic="true"
      >
        {toasts.map(toast => {
          const style = styleMap[toast.type];
          return (
            <div
              key={toast.id}
              role="alert"
              className={`toast show border-0 shadow-lg w-100 ${style.bg}`}
              style={{ pointerEvents: 'auto', borderRadius: '0.75rem' }}
            >
              <div className="d-flex align-items-start p-3 gap-2">
                <i className={`bi ${style.icon} fs-5 flex-shrink-0 mt-1`}></i>
                <div className="flex-grow-1 small" style={{ lineHeight: 1.4 }}>
                  <div className="fw-bold">{style.title}</div>
                  <div>{toast.message}</div>
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  aria-label="Close notification"
                  className={`btn-close flex-shrink-0 ${toast.type === 'warning' ? '' : 'btn-close-white'}`}
                ></button>
              </div>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
};

export const useToast = (): ToastContextValue => {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
};
