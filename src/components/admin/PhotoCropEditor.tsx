'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { adminJson } from '@/lib/adminClient';
import {
  cropBoxFromInsets,
  isValidCropBox,
  type PhotoCropBox,
  type PhotoCropDecision,
} from '@/lib/photoCrop';
import { suggestStatusBarCrop, type StatusBarSuggestion } from '@/lib/statusBarCrop';

type CropResponse = {
  ok: true;
  id: number;
  crop: PhotoCropBox | null;
  decision: PhotoCropDecision | null;
  reviewed_at: string | null;
};

type Insets = { top: number; right: number; bottom: number; left: number };

const emptyInsets = (): Insets => ({ top: 0, right: 0, bottom: 0, left: 0 });

function insetsFromCrop(sw: number, sh: number, crop: PhotoCropBox | null): Insets {
  if (!crop) return emptyInsets();
  return {
    top: crop.y,
    left: crop.x,
    right: Math.max(0, sw - crop.x - crop.width),
    bottom: Math.max(0, sh - crop.y - crop.height),
  };
}

export default function PhotoCropEditor(props: {
  photoId: number;
  previewUrl: string;
  initialCrop?: PhotoCropBox | null;
  initialDecision?: PhotoCropDecision | null;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [insets, setInsets] = useState<Insets>(emptyInsets());
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [suggestion, setSuggestion] = useState<StatusBarSuggestion | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!natural) return;
    setInsets(insetsFromCrop(natural.w, natural.h, props.initialCrop ?? null));
  }, [natural, props.initialCrop]);

  const analyzeSuggestion = useCallback((img: HTMLImageElement) => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        setSuggestion(
          suggestStatusBarCrop({ width: img.naturalWidth, height: img.naturalHeight }),
        );
        return;
      }
      ctx.drawImage(img, 0, 0);
      const { data } = ctx.getImageData(0, 0, img.naturalWidth, img.naturalHeight);
      setSuggestion(
        suggestStatusBarCrop({
          width: img.naturalWidth,
          height: img.naturalHeight,
          rgba: data,
        }),
      );
    } catch {
      setSuggestion(suggestStatusBarCrop({ width: img.naturalWidth, height: img.naturalHeight }));
    }
  }, []);

  const liveCrop =
    natural && cropBoxFromInsets(natural.w, natural.h, insets);

  const setInset = (key: keyof Insets, raw: string) => {
    const n = Math.max(0, Math.trunc(Number(raw) || 0));
    setInsets((prev) => ({ ...prev, [key]: n }));
  };

  const clientToImage = useCallback(
    (clientX: number, clientY: number) => {
      const stage = stageRef.current;
      const img = imgRef.current;
      if (!stage || !img || !natural) return null;
      const rect = stage.getBoundingClientRect();
      const displayW = rect.width;
      const displayH = rect.height;
      if (!(displayW > 0 && displayH > 0)) return null;
      const scale = Math.min(displayW / natural.w, displayH / natural.h);
      const drawnW = natural.w * scale;
      const drawnH = natural.h * scale;
      const offsetX = (displayW - drawnW) / 2;
      const offsetY = (displayH - drawnH) / 2;
      const x = Math.round((clientX - rect.left - offsetX) / scale);
      const y = Math.round((clientY - rect.top - offsetY) / scale);
      return {
        x: Math.min(natural.w, Math.max(0, x)),
        y: Math.min(natural.h, Math.max(0, y)),
      };
    },
    [natural],
  );

  const onPointerDown = (e: React.PointerEvent) => {
    const pt = clientToImage(e.clientX, e.clientY);
    if (!pt) return;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    setDrag({ x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y });
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const pt = clientToImage(e.clientX, e.clientY);
    if (!pt) return;
    setDrag({ ...drag, x1: pt.x, y1: pt.y });
  };

  const onPointerUp = () => {
    if (!drag || !natural) {
      setDrag(null);
      return;
    }
    const x = Math.min(drag.x0, drag.x1);
    const y = Math.min(drag.y0, drag.y1);
    const width = Math.abs(drag.x1 - drag.x0);
    const height = Math.abs(drag.y1 - drag.y0);
    setDrag(null);
    if (width < 2 || height < 2) return;
    const box = { x, y, width, height };
    if (!isValidCropBox(natural.w, natural.h, box)) return;
    setInsets(insetsFromCrop(natural.w, natural.h, box));
  };

  const post = async (body: Record<string, unknown>, okMessage: string) => {
    setBusy(true);
    const result = await adminJson<CropResponse>('/api/admin/photos/crop', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    setBusy(false);
    if (!result.ok) {
      props.onError(result.error || 'crop_failed');
      return;
    }
    props.onSaved(okMessage);
  };

  const saveCrop = async () => {
    if (!natural || !liveCrop) {
      props.onError('Load the preview and set a crop inside the image first.');
      return;
    }
    await post(
      {
        id: props.photoId,
        decision: 'cropped',
        crop: liveCrop,
        source_width: natural.w,
        source_height: natural.h,
      },
      `Photo ${props.photoId}: crop saved.`,
    );
  };

  const markNoneNeeded = async () => {
    if (!natural) {
      props.onError('Wait for the preview to load so source size is known.');
      return;
    }
    await post(
      {
        id: props.photoId,
        decision: 'none_needed',
        source_width: natural.w,
        source_height: natural.h,
      },
      `Photo ${props.photoId}: marked no crop needed.`,
    );
  };

  const clearCrop = async () => {
    await post({ id: props.photoId, decision: null }, `Photo ${props.photoId}: crop cleared.`);
  };

  const previewBox = liveCrop;
  const dragBox =
    drag && natural
      ? {
          x: Math.min(drag.x0, drag.x1),
          y: Math.min(drag.y0, drag.y1),
          width: Math.abs(drag.x1 - drag.x0),
          height: Math.abs(drag.y1 - drag.y0),
        }
      : null;

  return (
    <div style={{ display: 'grid', gap: 8, borderTop: '1px solid rgba(0,0,0,0.08)', paddingTop: 8 }}>
      <div style={{ fontWeight: 700, fontSize: 13 }}>Crop (#5765)</div>
      <div
        ref={stageRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        style={{
          position: 'relative',
          width: '100%',
          height: 200,
          background: 'rgba(0,0,0,0.04)',
          borderRadius: 8,
          overflow: 'hidden',
          touchAction: 'none',
          cursor: 'crosshair',
          userSelect: 'none',
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          ref={imgRef}
          src={props.previewUrl}
          alt=""
          draggable={false}
          onLoad={(e) => {
            const el = e.currentTarget;
            setNatural({ w: el.naturalWidth, h: el.naturalHeight });
            analyzeSuggestion(el);
          }}
          style={{ width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none' }}
        />
        {natural && (dragBox || previewBox) ? (
          <CropOverlay
            natural={natural}
            stageRef={stageRef}
            box={dragBox || previewBox!}
            provisional={Boolean(dragBox)}
          />
        ) : null}
      </div>
      {natural ? (
        <div style={{ fontSize: 12, opacity: 0.75 }}>
          Original {natural.w}×{natural.h}
          {previewBox ? ` · crop ${previewBox.width}×${previewBox.height}` : ''}
        </div>
      ) : (
        <div style={{ fontSize: 12, opacity: 0.75 }}>Loading preview…</div>
      )}
      {suggestion?.likely ? (
        <div
          style={{
            fontSize: 12,
            padding: '8px 10px',
            borderRadius: 8,
            background: 'rgba(11,87,208,0.08)',
            border: '1px solid rgba(11,87,208,0.25)',
            display: 'grid',
            gap: 6,
          }}
        >
          <strong>Looks like a screenshot with a status bar</strong>
          <span>{suggestion.reason}. Suggested top trim: {suggestion.suggestedTopInset}px. Nothing is saved until you click Save crop.</span>
          <button
            type="button"
            disabled={busy || !suggestion.suggestedCrop || !natural}
            onClick={() => {
              if (!natural || !suggestion.suggestedCrop) return;
              setInsets(insetsFromCrop(natural.w, natural.h, suggestion.suggestedCrop));
            }}
            style={btnStyle(busy)}
          >
            Use suggested crop
          </button>
        </div>
      ) : null}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
        {(['top', 'right', 'bottom', 'left'] as const).map((edge) => (
          <label key={edge} style={{ display: 'grid', gap: 2, fontSize: 12 }}>
            Trim {edge} (px)
            <input
              type="number"
              min={0}
              value={insets[edge]}
              onChange={(e) => setInset(edge, e.target.value)}
              style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid rgba(0,0,0,0.16)' }}
            />
          </label>
        ))}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        <button type="button" disabled={busy} onClick={() => void saveCrop()} style={btnStyle(busy)}>
          {busy ? 'Saving…' : 'Save crop'}
        </button>
        <button type="button" disabled={busy} onClick={() => void markNoneNeeded()} style={btnStyle(busy)}>
          No crop needed
        </button>
        <button type="button" disabled={busy} onClick={() => void clearCrop()} style={btnStyle(busy)}>
          Clear crop
        </button>
      </div>
      <div style={{ fontSize: 11, opacity: 0.7 }}>
        Drag a rectangle on the preview, or enter edge trims. Original B2 file stays untouched.
      </div>
    </div>
  );
}

function btnStyle(disabled: boolean): React.CSSProperties {
  return {
    padding: '8px 10px',
    borderRadius: 8,
    border: '1px solid rgba(0,0,0,0.18)',
    background: disabled ? 'rgba(0,0,0,0.05)' : 'white',
    cursor: disabled ? 'not-allowed' : 'pointer',
    fontWeight: 700,
    fontSize: 12,
  };
}

function CropOverlay(props: {
  natural: { w: number; h: number };
  stageRef: React.RefObject<HTMLDivElement | null>;
  box: PhotoCropBox;
  provisional: boolean;
}) {
  const [frame, setFrame] = useState<{ left: number; top: number; width: number; height: number } | null>(
    null,
  );

  useEffect(() => {
    const stage = props.stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const scale = Math.min(rect.width / props.natural.w, rect.height / props.natural.h);
    const drawnW = props.natural.w * scale;
    const drawnH = props.natural.h * scale;
    const offsetX = (rect.width - drawnW) / 2;
    const offsetY = (rect.height - drawnH) / 2;
    setFrame({
      left: offsetX + props.box.x * scale,
      top: offsetY + props.box.y * scale,
      width: props.box.width * scale,
      height: props.box.height * scale,
    });
  }, [props.box, props.natural, props.stageRef]);

  if (!frame) return null;
  return (
    <div
      style={{
        position: 'absolute',
        left: frame.left,
        top: frame.top,
        width: frame.width,
        height: frame.height,
        border: props.provisional ? '2px dashed rgba(0,0,0,0.75)' : '2px solid rgba(0,0,0,0.85)',
        boxShadow: '0 0 0 9999px rgba(0,0,0,0.35)',
        pointerEvents: 'none',
      }}
    />
  );
}
