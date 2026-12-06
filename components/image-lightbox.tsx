"use client";

import { useEffect } from "react";

export function ImageLightbox({
  open,
  src,
  alt,
  onClose,
}: {
  open: boolean;
  src: string | null;
  alt?: string;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !src) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={alt ? `查看图片：${alt}` : "查看图片"}
    >
      <button
        type="button"
        onClick={onClose}
        className="absolute right-5 top-5 flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-[16px] text-white transition-colors hover:bg-white/20"
        aria-label="关闭图片预览"
      >
        ✕
      </button>
      <img
        src={src}
        alt={alt ?? ""}
        onClick={(event) => event.stopPropagation()}
        className="max-h-[86vh] max-w-[92vw] rounded-md object-contain shadow-2xl"
      />
      {alt ? (
        <div className="absolute bottom-5 left-1/2 max-w-[90vw] -translate-x-1/2 truncate rounded bg-black/45 px-3 py-1.5 text-[12px] text-white/90">
          {alt}
        </div>
      ) : null}
    </div>
  );
}
