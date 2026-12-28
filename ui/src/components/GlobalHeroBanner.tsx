import React, { useEffect, useRef, useState } from 'react';
import { Check, Crosshair, ImagePlus, Loader2, Minus, Move, Plus, RotateCcw } from 'lucide-react';
import { BANNER_FIT_MODES, type BannerFitMode, type HeroBannerConfig } from '../types';

const FIT_MODE_META: Record<
  BannerFitMode,
  { label: string; fitClass: string; defaultPosY: number }
> = {
  'cover-center': { label: '居中覆盖', fitClass: 'object-cover', defaultPosY: 50 },
  'cover-top': { label: '顶部对齐', fitClass: 'object-cover', defaultPosY: 0 },
  'cover-bottom': { label: '底部对齐', fitClass: 'object-cover', defaultPosY: 100 },
  contain: { label: '完整适应', fitClass: 'object-contain', defaultPosY: 50 },
};

const MIN_ZOOM = 100;
const MAX_ZOOM = 200;
const ZOOM_STEP = 10;
const MAX_INPUT_FILE_BYTES = 15 * 1024 * 1024;
const MAX_BANNER_DATA_URL_LENGTH = 3 * 1024 * 1024;
const SAFE_DATA_URL_RE = /^data:image\/(png|jpeg|webp|gif|avif);base64,[A-Za-z0-9+/=]+$/;

function clampPercent(value: number, fallback = 50): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('无法读取图片内容'));
    };
    reader.onerror = () => reject(new Error('读取横幅图片失败'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片解码失败，请更换其他图片'));
    img.src = src;
  });
}

function encodeCanvasBanner(img: HTMLImageElement, maxSide: number, quality: number): string {
  const naturalW = img.naturalWidth || img.width || 1;
  const naturalH = img.naturalHeight || img.height || 1;
  const scale = Math.min(1, maxSide / Math.max(naturalW, naturalH));
  const width = Math.max(1, Math.round(naturalW * scale));
  const height = Math.max(1, Math.round(naturalH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前环境不支持图片压缩');
  ctx.drawImage(img, 0, 0, width, height);

  const webp = canvas.toDataURL('image/webp', quality);
  if (webp.startsWith('data:image/webp;base64,')) return webp;
  return canvas.toDataURL('image/jpeg', quality);
}

async function prepareBannerDataUrl(file: File): Promise<string> {
  if (file.type === 'image/svg+xml') {
    throw new Error('暂不支持 SVG 格式，请选择 PNG / JPG / WebP / GIF / AVIF 图片');
  }
  if (!file.type.startsWith('image/')) {
    throw new Error('请选择图片文件（PNG / JPG / WebP / GIF / AVIF）');
  }
  if (file.size > MAX_INPUT_FILE_BYTES) {
    throw new Error('原始图片超过 15 MB，请先适当裁剪后再试');
  }

  // Keep small GIFs intact to preserve animation.
  if (file.type === 'image/gif') {
    const raw = await readFileAsDataUrl(file);
    if (raw.length > MAX_BANNER_DATA_URL_LENGTH) {
      throw new Error('GIF 动图超过 2.2 MB 上限，请压缩后再上传');
    }
    if (!SAFE_DATA_URL_RE.test(raw)) {
      throw new Error('不支持的图片编码格式');
    }
    return raw;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    for (const [maxSide, quality] of [
      [1920, 0.86],
      [1440, 0.8],
      [1200, 0.72],
    ] as const) {
      const encoded = encodeCanvasBanner(img, maxSide, quality);
      if (encoded.length <= MAX_BANNER_DATA_URL_LENGTH && SAFE_DATA_URL_RE.test(encoded)) {
        return encoded;
      }
    }
    throw new Error('压缩后图片仍超过 2.2 MB 上限，请换用体积更小的图片');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export interface GlobalHeroBannerProps {
  config: HeroBannerConfig;
  imageSrc: string | null;
  saving?: boolean;
  loadingImage?: boolean;
  onUploadImage: (dataUrl: string) => Promise<void> | void;
  onChangeFitMode: (next: BannerFitMode) => Promise<void> | void;
  onChangeZoom: (next: number) => void;
  onChangePosition: (nextX: number, nextY: number) => void;
  onReset: () => Promise<void> | void;
  onNotify?: (tone: 'success' | 'warning' | 'danger' | 'info', text: string) => void;
}

export function GlobalHeroBanner({
  config,
  imageSrc,
  saving = false,
  loadingImage = false,
  onUploadImage,
  onChangeFitMode,
  onChangeZoom,
  onChangePosition,
  onReset,
  onNotify,
}: GlobalHeroBannerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bannerBoxRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startPosX: number;
    startPosY: number;
    denomX: number;
    denomY: number;
    moved: boolean;
    lastX: number;
    lastY: number;
  } | null>(null);

  const [processingFile, setProcessingFile] = useState(false);
  const [repositioning, setRepositioning] = useState(false);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);

  const fitMode: BannerFitMode = BANNER_FIT_MODES.includes(config.fitMode)
    ? config.fitMode
    : 'cover-center';
  const fitMeta = FIT_MODE_META[fitMode];
  const zoom = Number.isFinite(config.zoom)
    ? Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.trunc(config.zoom)))
    : 100;
  const persistedPosX = clampPercent(config.positionX, 50);
  const persistedPosY = clampPercent(config.positionY, fitMeta.defaultPosY);
  const posX = dragPos ? dragPos.x : persistedPosX;
  const posY = dragPos ? dragPos.y : persistedPosY;
  const isDragging = dragPos !== null;

  const isDefault =
    !config.hasImage &&
    !imageSrc &&
    fitMode === 'cover-center' &&
    zoom === 100 &&
    persistedPosX === 50 &&
    persistedPosY === 50;
  const busy = saving || processingFile;
  const canDragImage = Boolean(imageSrc && !busy);

  useEffect(() => {
    if (!imageSrc) {
      setRepositioning(false);
      setDragPos(null);
    }
  }, [imageSrc]);

  useEffect(() => {
    if (!repositioning) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter') {
        setRepositioning(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [repositioning]);

  // Wheel-to-zoom while in focused reposition mode.
  useEffect(() => {
    if (!repositioning || !imageSrc) return;
    const el = bannerBoxRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
      const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom + delta));
      if (next !== zoom) {
        onChangeZoom(next);
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [imageSrc, onChangeZoom, repositioning, zoom]);

  const handlePickBanner = () => {
    if (busy) return;
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setProcessingFile(true);
    try {
      const dataUrl = await prepareBannerDataUrl(file);
      await onUploadImage(dataUrl);
      setRepositioning(true);
    } catch (err) {
      onNotify?.('warning', err instanceof Error ? err.message : '处理横幅图片失败');
    } finally {
      setProcessingFile(false);
    }
  };

  const handleCycleFitMode = () => {
    if (busy) return;
    const idx = BANNER_FIT_MODES.indexOf(fitMode);
    const next = BANNER_FIT_MODES[(idx + 1) % BANNER_FIT_MODES.length];
    void onChangeFitMode(next);
  };

  const handleZoomOut = () => {
    if (zoom <= MIN_ZOOM) return;
    onChangeZoom(Math.max(MIN_ZOOM, zoom - ZOOM_STEP));
  };

  const handleZoomIn = () => {
    if (zoom >= MAX_ZOOM) return;
    onChangeZoom(Math.min(MAX_ZOOM, zoom + ZOOM_STEP));
  };

  const handleCenterPosition = () => {
    if (busy) return;
    setDragPos(null);
    onChangePosition(50, 50);
  };

  const handleReset = () => {
    if (isDefault || busy) return;
    setRepositioning(false);
    setDragPos(null);
    void onReset();
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canDragImage || e.button !== 0) return;
    // Ignore clicks starting inside the bottom control toolbar.
    if ((e.target as HTMLElement).closest('[data-banner-toolbar="true"]')) return;

    const box = bannerBoxRef.current;
    const img = imgRef.current;
    if (!box || !img) return;

    const rect = box.getBoundingClientRect();
    const W = Math.max(1, rect.width);
    const H = Math.max(1, rect.height);
    const natW = img.naturalWidth || W;
    const natH = img.naturalHeight || H;
    const baseScale =
      fitMode === 'contain' ? Math.min(W / natW, H / natH) : Math.max(W / natW, H / natH);
    const zoomFactor = zoom / 100;
    const renderedW = natW * baseScale * zoomFactor;
    const renderedH = natH * baseScale * zoomFactor;

    // Exact 1:1 cursor tracking denominator: y = (H - renderedH) * (posY / 100)
    const denomX = Math.abs(W - renderedW) >= 4 ? W - renderedW : 0;
    const denomY = Math.abs(H - renderedH) >= 4 ? H - renderedH : 0;

    if (denomX === 0 && denomY === 0) {
      if (repositioning) {
        onNotify?.('info', '当前图片刚好铺满横幅，先点「+」放大即可自由拖动位置');
      }
      return;
    }

    e.preventDefault();
    box.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPosX: persistedPosX,
      startPosY: persistedPosY,
      denomX,
      denomY,
      moved: false,
      lastX: persistedPosX,
      lastY: persistedPosY,
    };
    setDragPos({ x: persistedPosX, y: persistedPosY });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    if (!drag.moved && Math.hypot(dx, dy) < 2) return;
    drag.moved = true;

    const nextX =
      drag.denomX !== 0 ? clampPercent(drag.startPosX + (dx / drag.denomX) * 100) : drag.startPosX;
    const nextY =
      drag.denomY !== 0 ? clampPercent(drag.startPosY + (dy / drag.denomY) * 100) : drag.startPosY;

    if (nextX !== drag.lastX || nextY !== drag.lastY) {
      drag.lastX = nextX;
      drag.lastY = nextY;
      setDragPos({ x: nextX, y: nextY });
    }
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragStateRef.current = null;
    try {
      bannerBoxRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore release errors if pointer capture already ended.
    }
    const changed = drag.lastX !== drag.startPosX || drag.lastY !== drag.startPosY;
    setDragPos(null);
    if (drag.moved && changed) {
      onChangePosition(drag.lastX, drag.lastY);
    }
  };

  const scaleTransform = zoom !== 100 ? `scale(${(zoom / 100).toFixed(2)})` : undefined;
  const focalPoint = `${posX}% ${posY}%`;

  return (
    <section aria-label="全局插件横幅" className="app-shell pt-3.5 pb-2">
      <div
        ref={bannerBoxRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        className={`hero-banner-shell relative overflow-hidden rounded-[22px] h-[152px] sm:h-[168px] select-none ${
          canDragImage ? (isDragging ? 'cursor-grabbing' : 'cursor-grab') : ''
        }`}
        style={{ touchAction: canDragImage ? 'none' : undefined }}
      >
        {/* Background Layer: Custom Persisted Image or Built-in Soft-Glow Illustration */}
        {imageSrc ? (
          <img
            ref={imgRef}
            src={imageSrc}
            alt="Sub-agent-orchestrator 横幅背景"
            draggable={false}
            decoding="sync"
            style={{
              objectPosition: focalPoint,
              transformOrigin: focalPoint,
              transform: scaleTransform,
            }}
            className={`absolute inset-0 w-full h-full ${
              isDragging ? '' : 'transition-transform duration-150 ease-out'
            } ${fitMeta.fitClass}`}
          />
        ) : (
          <div
            aria-hidden="true"
            style={{ transform: scaleTransform }}
            className="hero-banner-default-bg absolute inset-0 transition-transform duration-200 ease-out"
          >
            {/* Soft Editorial Vector Artwork (100% Offline, CSP-Safe) */}
            <svg
              viewBox="0 0 960 220"
              preserveAspectRatio="xMidYMid slice"
              className="w-full h-full"
            >
              <defs>
                <linearGradient id="heroRibbonA" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="var(--accent-start)" stopOpacity="0.28" />
                  <stop offset="55%" stopColor="var(--accent-end)" stopOpacity="0.16" />
                  <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.06" />
                </linearGradient>
                <linearGradient id="heroRibbonB" x1="0%" y1="100%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#34d399" stopOpacity="0.22" />
                  <stop offset="48%" stopColor="var(--accent-end)" stopOpacity="0.18" />
                  <stop offset="100%" stopColor="#f472b6" stopOpacity="0.14" />
                </linearGradient>
                <radialGradient id="heroOrbA" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#f9a8d4" stopOpacity="0.34" />
                  <stop offset="70%" stopColor="#f9a8d4" stopOpacity="0.08" />
                  <stop offset="100%" stopColor="#f9a8d4" stopOpacity="0" />
                </radialGradient>
                <radialGradient id="heroOrbB" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#5eead4" stopOpacity="0.36" />
                  <stop offset="68%" stopColor="#5eead4" stopOpacity="0.09" />
                  <stop offset="100%" stopColor="#5eead4" stopOpacity="0" />
                </radialGradient>
                <radialGradient id="heroOrbC" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="var(--accent-start)" stopOpacity="0.32" />
                  <stop offset="72%" stopColor="var(--accent-end)" stopOpacity="0.08" />
                  <stop offset="100%" stopColor="var(--accent-end)" stopOpacity="0" />
                </radialGradient>
              </defs>

              <circle cx="150" cy="48" r="145" fill="url(#heroOrbB)" />
              <circle cx="330" cy="175" r="150" fill="url(#heroOrbA)" />
              <circle cx="480" cy="70" r="165" fill="url(#heroOrbC)" />

              <path
                d="M-40 165 C 120 40, 290 210, 470 92 C 610 0, 740 135, 990 48 L 990 240 L -40 240 Z"
                fill="url(#heroRibbonA)"
              />
              <path
                d="M-20 82 C 165 180, 320 20, 515 112 C 675 188, 790 60, 990 120 L 990 240 L -20 240 Z"
                fill="url(#heroRibbonB)"
              />

              <g fill="none" stroke="var(--accent-fg)" strokeOpacity="0.18" strokeWidth="1.2">
                <path d="M 48 168 Q 190 54, 382 128 T 690 74" />
                <path d="M 90 30 Q 250 142, 430 62 T 760 138" strokeDasharray="4 6" />
                <circle cx="242" cy="96" r="24" />
                <circle cx="242" cy="96" r="42" strokeOpacity="0.1" />
                <circle cx="478" cy="108" r="16" />
              </g>
              <g fill="var(--accent-fg)" fillOpacity="0.26">
                <circle cx="136" cy="118" r="3" />
                <circle cx="242" cy="96" r="3.5" />
                <circle cx="356" cy="122" r="2.5" />
                <circle cx="478" cy="108" r="3" />
                <circle cx="566" cy="74" r="2" />
              </g>
            </svg>
          </div>
        )}

        {/* Right-Side Atmospheric Scrim for Crisp Title Contrast Over Any Artwork */}
        <div
          aria-hidden="true"
          className={`hero-banner-scrim absolute inset-0 pointer-events-none transition-opacity duration-150 ${
            repositioning || isDragging ? 'opacity-25' : 'opacity-100'
          }`}
        />

        {/* Reposition Guide Overlay */}
        {(repositioning || isDragging) && imageSrc && (
          <div
            aria-hidden="true"
            className="hero-reposition-grid absolute inset-0 rounded-[22px] pointer-events-none z-10"
          />
        )}

        {/* Top-Center Framing Hint While Repositioning */}
        {repositioning && imageSrc && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 pointer-events-none">
            <span className="hero-pill-static inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-[11px] font-medium whitespace-nowrap">
              <Move className="w-3 h-3 shrink-0 opacity-80" />
              <span>拖动画面调整选取位置 · 滚轮缩放</span>
            </span>
          </div>
        )}

        {/* Right-Aligned Editorial Title Block */}
        <div
          className={`relative z-10 h-full flex items-center justify-end px-6 sm:px-10 pointer-events-none transition-opacity duration-150 ${
            repositioning || isDragging ? 'opacity-25' : 'opacity-100'
          }`}
        >
          <div className="text-right max-w-[68%] sm:max-w-[54%]">
            <div className="text-[11px] font-mono tracking-[0.14em] uppercase text-[var(--fg-secondary)] opacity-85 mb-1 truncate">
              Sub-agent-orchestrator
            </div>
            <h1 className="hero-banner-title text-[24px] sm:text-[32px] font-semibold tracking-wide leading-tight m-0">
              子代理控制台
            </h1>
          </div>
        </div>

        {/* Bottom-Left Frosted Glass Pill Controls */}
        <div
          role="toolbar"
          aria-label="横幅外观控制"
          data-banner-toolbar="true"
          className="absolute left-3.5 bottom-3.5 z-20 flex flex-wrap items-center gap-1.5"
        >
          {repositioning && imageSrc ? (
            <>
              <button
                type="button"
                onClick={() => setRepositioning(false)}
                className="hero-pill-accent inline-flex items-center gap-1 h-7 px-3 rounded-full text-[11px] font-medium cursor-pointer"
              >
                <Check className="w-3 h-3 shrink-0" />
                <span>完成调整</span>
              </button>

              <button
                type="button"
                disabled={busy || (posX === 50 && posY === 50)}
                onClick={handleCenterPosition}
                title="将焦点重置到画面正中（50%, 50%）"
                className="hero-pill inline-flex items-center gap-1 h-7 px-3 rounded-full text-[11px] font-medium cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Crosshair className="w-3 h-3 shrink-0 opacity-80" />
                <span>居中</span>
              </button>

              <button
                type="button"
                onClick={handleZoomOut}
                disabled={zoom <= MIN_ZOOM}
                aria-label="缩小横幅"
                title={`缩小横幅（当前 ${zoom}%，自动保存）`}
                className="hero-pill inline-flex items-center justify-center w-7 h-7 rounded-full cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Minus className="w-3 h-3" />
              </button>

              <button
                type="button"
                onClick={handleZoomIn}
                disabled={zoom >= MAX_ZOOM}
                aria-label="放大横幅"
                title={`放大横幅（当前 ${zoom}%，自动保存）`}
                className="hero-pill inline-flex items-center justify-center w-7 h-7 rounded-full cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Plus className="w-3 h-3" />
              </button>

              <span className="hero-pill-static inline-flex items-center h-7 px-2.5 rounded-full text-[10px] font-mono tabular-nums">
                {posX}% · {posY}%{zoom !== 100 ? ` · ${zoom}%` : ''}
              </span>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={handlePickBanner}
                className="hero-pill inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-[11px] font-medium cursor-pointer disabled:opacity-60 disabled:cursor-wait"
              >
                {busy ? (
                  <Loader2 className="w-3 h-3 shrink-0 animate-spin opacity-80" />
                ) : (
                  <ImagePlus className="w-3 h-3 shrink-0 opacity-80" />
                )}
                <span>{processingFile ? '压缩中…' : saving ? '保存中…' : '更换横幅'}</span>
              </button>

              {imageSrc && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setRepositioning(true)}
                  title="进入构图模式，自由拖动调整横幅截取位置（平时也可直接拖动画布）"
                  className="hero-pill inline-flex items-center gap-1 h-7 px-3 rounded-full text-[11px] font-medium cursor-pointer disabled:opacity-60"
                >
                  <Move className="w-3 h-3 shrink-0 opacity-80" />
                  <span>调整位置</span>
                </button>
              )}

              <button
                type="button"
                disabled={busy}
                onClick={handleCycleFitMode}
                title="点击切换图片适配与对齐预设（自动保存）"
                className="hero-pill inline-flex items-center h-7 px-3 rounded-full text-[11px] font-medium cursor-pointer disabled:opacity-60"
              >
                {fitMeta.label}
              </button>

              <button
                type="button"
                onClick={handleZoomOut}
                disabled={zoom <= MIN_ZOOM}
                aria-label="缩小横幅"
                title={`缩小横幅（当前 ${zoom}%，自动保存）`}
                className="hero-pill inline-flex items-center justify-center w-7 h-7 rounded-full cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Minus className="w-3 h-3" />
              </button>

              <button
                type="button"
                onClick={handleZoomIn}
                disabled={zoom >= MAX_ZOOM}
                aria-label="放大横幅"
                title={`放大横幅（当前 ${zoom}%，自动保存）`}
                className="hero-pill inline-flex items-center justify-center w-7 h-7 rounded-full cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Plus className="w-3 h-3" />
              </button>

              <button
                type="button"
                onClick={handleReset}
                disabled={isDefault || busy}
                title="恢复默认横幅并清理本地持久化图片"
                className="hero-pill inline-flex items-center gap-1 h-7 px-3 rounded-full text-[11px] font-medium cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <RotateCcw className="w-3 h-3 shrink-0 opacity-75" />
                <span>恢复默认</span>
              </button>

              {zoom !== 100 && (
                <span className="hero-pill-static inline-flex items-center h-7 px-2.5 rounded-full text-[10px] font-mono tabular-nums">
                  {zoom}%
                </span>
              )}

              {loadingImage && !imageSrc && config.hasImage && (
                <span className="hero-pill-static inline-flex items-center gap-1 h-7 px-2.5 rounded-full text-[10px]">
                  <Loader2 className="w-2.5 h-2.5 animate-spin" />
                  <span>加载横幅…</span>
                </span>
              )}
            </>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
          onChange={(e) => void handleFileChange(e)}
          className="hidden"
          aria-hidden="true"
        />
      </div>
    </section>
  );
}
