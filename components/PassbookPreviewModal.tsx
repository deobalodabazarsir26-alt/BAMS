import React, { useEffect, useRef, useState } from 'react';
import { getDrivePreviewUrl, openDocumentInNewTab } from '../utils/accountHelpers';

interface PassbookPreviewModalProps {
  docUrl: string;
  title?: string;
  onClose: () => void;
  onOpenError?: () => void;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.25;

const PassbookPreviewModal: React.FC<PassbookPreviewModalProps> = ({
  docUrl,
  title = 'Passbook Preview',
  onClose,
  onOpenError
}) => {
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);

  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);
  const lastTapRef = useRef<number>(0);

  const isDrive = docUrl.includes('drive.google.com');
  const isPdf = docUrl.startsWith('data:application/pdf') || /\.pdf(\?|$)/i.test(docUrl);
  const isImage =
    docUrl.startsWith('data:image') ||
    (!isDrive && !isPdf && /\.(jpg|jpeg|png|webp|gif|bmp|svg)(\?|$)/i.test(docUrl));

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === '+' || e.key === '=') {
        setZoom(z => Math.min(MAX_ZOOM, Number((z + ZOOM_STEP).toFixed(2))));
      } else if (e.key === '-') {
        setZoom(z => Math.max(MIN_ZOOM, Number((z - ZOOM_STEP).toFixed(2))));
      } else if (e.key === 'r' || e.key === 'R') {
        setRotation(r => (r + 90) % 360);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const clampZoom = (val: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(val.toFixed(2))));

  const handleZoomIn = () => setZoom(z => clampZoom(z + ZOOM_STEP));
  const handleZoomOut = () => {
    setZoom(z => {
      const next = clampZoom(z - ZOOM_STEP);
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  };
  const handleRotateLeft = () => setRotation(r => (r - 90 + 360) % 360);
  const handleRotateRight = () => setRotation(r => (r + 90) % 360);
  const handleReset = () => {
    setZoom(1);
    setRotation(0);
    setPan({ x: 0, y: 0 });
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (!isImage) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
    setZoom(z => {
      const next = clampZoom(z + delta);
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!isImage || e.pointerType === 'touch') return;
    if (zoom <= 1) return;
    setIsDragging(true);
    dragStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDragging || !dragStartRef.current) return;
    setPan({
      x: dragStartRef.current.panX + (e.clientX - dragStartRef.current.x),
      y: dragStartRef.current.panY + (e.clientY - dragStartRef.current.y)
    });
  };

  const handlePointerUp = () => {
    setIsDragging(false);
    dragStartRef.current = null;
  };

  const getTouchDist = (t1: React.Touch, t2: React.Touch) =>
    Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (!isImage) return;
    if (e.touches.length === 2) {
      pinchStartRef.current = { dist: getTouchDist(e.touches[0], e.touches[1]), zoom };
      dragStartRef.current = null;
    } else if (e.touches.length === 1) {
      const now = Date.now();
      if (now - lastTapRef.current < 280) {
        if (zoom > 1) {
          setZoom(1);
          setPan({ x: 0, y: 0 });
        } else {
          setZoom(2);
        }
        lastTapRef.current = 0;
        return;
      }
      lastTapRef.current = now;
      if (zoom > 1) {
        dragStartRef.current = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
          panX: pan.x,
          panY: pan.y
        };
      }
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!isImage) return;
    if (e.touches.length === 2 && pinchStartRef.current) {
      const ratio = getTouchDist(e.touches[0], e.touches[1]) / (pinchStartRef.current.dist || 1);
      const nextZoom = clampZoom(pinchStartRef.current.zoom * ratio);
      setZoom(nextZoom);
      if (nextZoom <= 1) setPan({ x: 0, y: 0 });
    } else if (e.touches.length === 1 && dragStartRef.current && zoom > 1) {
      setPan({
        x: dragStartRef.current.panX + (e.touches[0].clientX - dragStartRef.current.x),
        y: dragStartRef.current.panY + (e.touches[0].clientY - dragStartRef.current.y)
      });
    }
  };

  const handleTouchEnd = () => {
    pinchStartRef.current = null;
    dragStartRef.current = null;
  };

  const handleDoubleClick = () => {
    if (!isImage) return;
    if (zoom > 1) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
    } else {
      setZoom(2);
    }
  };

  const iframeSrc = isDrive ? getDrivePreviewUrl(docUrl) : docUrl;

  return (
    <div
      className="position-fixed top-0 start-0 w-100 h-100 d-flex flex-column text-white"
      style={{ zIndex: 1080, backgroundColor: 'rgba(15, 23, 42, 0.96)' }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      {/* Top Toolbar */}
      <div className="d-flex align-items-center justify-content-between px-3 py-2 border-bottom border-secondary border-opacity-50 flex-shrink-0">
        <div className="d-flex align-items-center gap-2 overflow-hidden">
          <i className="bi bi-file-earmark-text text-info fs-5 flex-shrink-0"></i>
          <span className="fw-semibold text-truncate">{title}</span>
          {!isImage && (
            <span className="badge bg-secondary bg-opacity-50 fw-normal extra-small flex-shrink-0">
              {isDrive ? 'Drive' : isPdf ? 'PDF' : 'Document'}
            </span>
          )}
        </div>
        <div className="d-flex align-items-center gap-2 flex-shrink-0">
          <button
            type="button"
            onClick={() => {
              const opened = openDocumentInNewTab(docUrl);
              if (!opened && onOpenError) onOpenError();
            }}
            className="btn btn-sm btn-outline-light d-flex align-items-center gap-1"
            title="Open in new tab"
          >
            <i className="bi bi-box-arrow-up-right"></i>
            <span className="d-none d-sm-inline">Open</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="btn btn-sm btn-light rounded-circle d-flex align-items-center justify-content-center"
            style={{ width: '34px', height: '34px' }}
            aria-label="Close preview"
          >
            <i className="bi bi-x-lg"></i>
          </button>
        </div>
      </div>

      {/* Viewport Area */}
      <div
        className="flex-grow-1 position-relative d-flex align-items-center justify-content-center overflow-auto p-3"
        style={{
          touchAction: isImage ? 'none' : 'auto',
          cursor: isImage && zoom > 1 ? (isDragging ? 'grabbing' : 'grab') : 'default'
        }}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onDoubleClick={handleDoubleClick}
      >
        {isImage ? (
          <img
            src={docUrl}
            alt={title}
            draggable={false}
            className="rounded shadow-lg"
            style={{
              maxWidth: '100%',
              maxHeight: '100%',
              objectFit: 'contain',
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg)`,
              transition: isDragging ? 'none' : 'transform 0.18s ease-out',
              transformOrigin: 'center center',
              userSelect: 'none'
            }}
          />
        ) : (
          <div
            className="w-100 h-100 d-flex align-items-center justify-content-center"
            style={{ overflow: 'auto' }}
          >
            <div
              className="bg-white rounded shadow-lg overflow-hidden"
              style={{
                width: `${Math.max(100, zoom * 100)}%`,
                height: `${Math.max(100, zoom * 100)}%`,
                minWidth: '100%',
                minHeight: '100%',
                transform: `rotate(${rotation}deg)`,
                transition: 'transform 0.2s ease-out',
                transformOrigin: 'center center'
              }}
            >
              <iframe
                src={iframeSrc}
                title={title}
                className="w-100 h-100 border-0"
                allow="autoplay"
              ></iframe>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Interactive Controls */}
      <div className="d-flex justify-content-center p-3 flex-shrink-0">
        <div
          className="d-inline-flex align-items-center flex-wrap justify-content-center gap-1 bg-dark bg-opacity-75 border border-secondary border-opacity-50 rounded-pill px-2 py-1 shadow-lg"
        >
          <button
            type="button"
            onClick={handleZoomOut}
            disabled={zoom <= MIN_ZOOM}
            className="btn btn-sm btn-link text-white text-decoration-none px-2"
            aria-label="Zoom out"
            title="Zoom out (-)"
          >
            <i className="bi bi-zoom-out fs-5"></i>
          </button>

          <button
            type="button"
            onClick={handleReset}
            className="btn btn-sm btn-link text-white text-decoration-none fw-semibold font-monospace px-2"
            title="Reset zoom and rotation"
            style={{ minWidth: '58px' }}
          >
            {Math.round(zoom * 100)}%
          </button>

          <button
            type="button"
            onClick={handleZoomIn}
            disabled={zoom >= MAX_ZOOM}
            className="btn btn-sm btn-link text-white text-decoration-none px-2"
            aria-label="Zoom in"
            title="Zoom in (+)"
          >
            <i className="bi bi-zoom-in fs-5"></i>
          </button>

          <div className="vr bg-secondary mx-1 my-1"></div>

          <button
            type="button"
            onClick={handleRotateLeft}
            className="btn btn-sm btn-link text-white text-decoration-none px-2"
            aria-label="Rotate left 90 degrees"
            title="Rotate left"
          >
            <i className="bi bi-arrow-counterclockwise fs-5"></i>
          </button>

          <button
            type="button"
            onClick={handleRotateRight}
            className="btn btn-sm btn-link text-white text-decoration-none px-2"
            aria-label="Rotate right 90 degrees"
            title="Rotate right (R)"
          >
            <i className="bi bi-arrow-clockwise fs-5"></i>
          </button>

          <div className="vr bg-secondary mx-1 my-1"></div>

          <button
            type="button"
            onClick={handleReset}
            disabled={zoom === 1 && rotation === 0 && pan.x === 0 && pan.y === 0}
            className="btn btn-sm btn-link text-info text-decoration-none px-2 fw-semibold"
            aria-label="Reset view"
          >
            Reset
          </button>
        </div>
      </div>
    </div>
  );
};

export default PassbookPreviewModal;
