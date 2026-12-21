'use client';

// Reusable Zoomable & Rotatable Photo Viewer for Meter Photos (and other inspection images)
// Version 1.0 - Supports Zoom (100%-400%), Drag/Pan, 90-degree Rotation, Wheel Zoom, Double-Click & Keyboard Shortcuts

import React, { useState, useEffect, useRef, useCallback } from 'react';

interface ZoomablePhotoViewerProps {
  src: string;
  alt: string;
  resetKey?: string | number;
  enableKeyboardShortcuts?: boolean;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.5;

export const ZoomablePhotoViewer: React.FC<ZoomablePhotoViewerProps> = ({
  src,
  alt,
  resetKey,
  enableKeyboardShortcuts = true,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  const [zoom, setZoom] = useState<number>(1);
  const [rotation, setRotation] = useState<number>(0);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const resetView = useCallback(() => {
    setZoom(1);
    setRotation(0);
    setPan({ x: 0, y: 0 });
    setIsDragging(false);
    dragStartRef.current = null;
  }, []);

  const zoomIn = useCallback(() => {
    setZoom((prev) => Math.min(MAX_ZOOM, Number((prev + ZOOM_STEP).toFixed(2))));
  }, []);

  const zoomOut = useCallback(() => {
    setZoom((prev) => {
      const next = Math.max(MIN_ZOOM, Number((prev - ZOOM_STEP).toFixed(2)));
      if (next <= MIN_ZOOM) {
        setPan({ x: 0, y: 0 });
      }
      return next;
    });
  }, []);

  const rotateLeft = useCallback(() => {
    setRotation((prev) => prev - 90);
  }, []);

  const rotateRight = useCallback(() => {
    setRotation((prev) => prev + 90);
  }, []);

  // Auto-reset view whenever room/image changes
  useEffect(() => {
    resetView();
  }, [resetKey, src, resetView]);

  // Smooth wheel zoom with non-passive listener so modal scroll doesn't steal wheel events
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const delta = e.deltaY < 0 ? 0.25 : -0.25;
      setZoom((prev) => {
        const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number((prev + delta).toFixed(2))));
        if (next <= MIN_ZOOM) {
          setPan({ x: 0, y: 0 });
        }
        return next;
      });
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheel);
    };
  }, []);

  // Keyboard shortcuts: R (rotate +90), +/- (zoom), 0 (reset)
  useEffect(() => {
    if (!enableKeyboardShortcuts) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        rotateRight();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        zoomIn();
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        zoomOut();
      } else if (e.key === '0') {
        e.preventDefault();
        resetView();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [enableKeyboardShortcuts, rotateRight, zoomIn, zoomOut, resetView]);

  const handleDoubleClick = () => {
    if (zoom > MIN_ZOOM) {
      setZoom(MIN_ZOOM);
      setPan({ x: 0, y: 0 });
    } else {
      setZoom(2.5);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (zoom <= MIN_ZOOM) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
    setIsDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    setPan({
      x: dragStartRef.current.panX + dx,
      y: dragStartRef.current.panY + dy,
    });
  };

  const handlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    dragStartRef.current = null;
    setIsDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
  };

  const normalizedRotation = ((rotation % 360) + 360) % 360;

  return (
    <div className="w-full h-full flex flex-col bg-black">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-950/90 border-b border-slate-800 text-xs shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={rotateLeft}
            className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-lg font-bold transition cursor-pointer"
            title="หมุนซ้าย 90°"
          >
            ↺ หมุนซ้าย
          </button>
          <button
            type="button"
            onClick={rotateRight}
            className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-lg font-bold transition cursor-pointer"
            title="หมุนขวา 90° (คีย์ลัด R)"
          >
            ↻ หมุนขวา
          </button>
          <span className="text-[10px] text-slate-400 font-mono px-1">
            {normalizedRotation}°
          </span>

          <span className="h-4 w-px bg-slate-700 mx-0.5 hidden sm:inline-block" />

          <button
            type="button"
            disabled={zoom <= MIN_ZOOM}
            onClick={zoomOut}
            className="w-7 h-7 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white rounded-lg font-bold text-sm flex items-center justify-center transition cursor-pointer"
            title="ซูมออก (คีย์ลัด -)"
          >
            −
          </button>
          <span className="min-w-[46px] text-center font-mono font-bold text-sky-400 text-[11px] bg-slate-900 px-1.5 py-1 rounded border border-slate-700">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            disabled={zoom >= MAX_ZOOM}
            onClick={zoomIn}
            className="w-7 h-7 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white rounded-lg font-bold text-sm flex items-center justify-center transition cursor-pointer"
            title="ซูมเข้า (คีย์ลัด +)"
          >
            +
          </button>

          <button
            type="button"
            onClick={resetView}
            className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-amber-300 rounded-lg font-bold transition cursor-pointer"
            title="รีเซ็ตมุมมอง (คีย์ลัด 0)"
          >
            🔄 รีเซ็ต
          </button>
        </div>

        <span className="hidden lg:inline text-[10px] text-slate-400">
          ล้อเมาส์/ดับเบิลคลิกเพื่อซูม • ลากเลื่อนเมื่อขยาย • คีย์ลัด R หมุน, +/- ซูม, 0 รีเซ็ต, ←/→ เปลี่ยนห้อง
        </span>
      </div>

      {/* Interactive Image Canvas */}
      <div
        ref={containerRef}
        onDoubleClick={handleDoubleClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        className={`relative overflow-hidden flex items-center justify-center w-full h-[48vh] sm:h-[62vh] bg-black select-none touch-none ${
          zoom > MIN_ZOOM ? (isDragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-zoom-in'
        }`}
      >
        <img
          src={src}
          alt={alt}
          draggable={false}
          className="max-h-full max-w-full object-contain pointer-events-none select-none"
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg)`,
            transition: isDragging ? 'none' : 'transform 150ms ease-out',
          }}
        />
        {zoom <= MIN_ZOOM && (
          <div className="absolute bottom-2 right-2 bg-black/70 text-slate-200 text-[10px] px-2 py-0.5 rounded-full pointer-events-none border border-slate-700/60">
            ดับเบิลคลิกหรือกด + เพื่อซูม
          </div>
        )}
      </div>
    </div>
  );
};
