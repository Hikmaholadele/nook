"use client";

import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { cn } from "./ui";

/** Width of the Delete button once it is uncovered. */
const OPEN = 88;
/** Movement before a touch counts as a swipe and not a tap or a scroll. */
const SLOP = 10;

/**
 * Slides a list item left, by touch, to uncover a Delete button. Sliding it
 * more than half way deletes at once. Touch only: every list that uses this
 * must also offer deleting in a way that works with a mouse, the keyboard
 * and a screen reader.
 */
export function SwipeToDelete({
  label,
  onDelete,
  disabled,
  className,
  children,
}: {
  /** Name of the uncovered button. */
  label: string;
  onDelete: () => void;
  disabled?: boolean;
  /** For the sliding part. It needs a background, to cover the button. */
  className?: string;
  children: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  const touch = useRef<{ id: number; x: number; y: number; from: number; swiping: boolean } | null>(null);
  /** A swipe can end with a click on what is under the finger; that one is not meant. */
  const swallowClick = useRef(false);
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const shown = disabled ? 0 : offset;
  const open = shown > 0 && !dragging;

  // Keep the browser from treating a swipe as a fling too: it would ignore a tap that follows quickly,
  // such as on Undo. React's own touch listeners are passive and cannot do this.
  useEffect(() => {
    const el = row.current;
    const claim = (e: TouchEvent) => {
      if (touch.current?.swiping && e.cancelable) e.preventDefault();
    };
    el?.addEventListener("touchmove", claim, { passive: false });
    return () => el?.removeEventListener("touchmove", claim);
  }, []);

  // Touching anything else closes it.
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (!(e.target instanceof Node && row.current?.contains(e.target))) setOffset(0);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    swallowClick.current = false;
    if (disabled || e.pointerType === "mouse" || !e.isPrimary) return;
    touch.current = { id: e.pointerId, x: e.clientX, y: e.clientY, from: offset, swiping: false };
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const t = touch.current;
    if (!t || t.id !== e.pointerId) return;
    const dx = e.clientX - t.x;
    if (!t.swiping) {
      const dy = Math.abs(e.clientY - t.y);
      if (Math.max(Math.abs(dx), dy) < SLOP) return;
      if (dy >= Math.abs(dx)) {
        touch.current = null; // scrolling
        return;
      }
      t.swiping = true;
      swallowClick.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragging(true);
    }
    setOffset(Math.min(e.currentTarget.offsetWidth, Math.max(0, t.from - dx)));
  }

  function onPointerEnd(e: PointerEvent<HTMLDivElement>) {
    const t = touch.current;
    if (!t || t.id !== e.pointerId) return;
    touch.current = null;
    if (!t.swiping) return;
    setDragging(false);
    const distance = t.from - (e.clientX - t.x);
    if (e.type === "pointerup" && distance > e.currentTarget.offsetWidth / 2) {
      setOffset(0);
      onDelete();
    } else {
      setOffset(e.type === "pointerup" && distance > OPEN / 2 ? OPEN : 0);
    }
  }

  return (
    // Clipped only while it slides, so that focus outlines are not cut off.
    // Touches are followed here and not on the sliding part, which may still be on its way back.
    <div
      ref={row}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      className={cn("relative h-full", !disabled && "touch-pan-y touch-pinch-zoom", shown > 0 && "overflow-hidden")}
    >
      <div
        onClickCapture={(e) => {
          if (e.detail === 0 || (!swallowClick.current && !open)) return; // 0: a key or a screen reader
          // After a swipe, or a tap on the open row, which only closes it.
          e.preventDefault();
          e.stopPropagation();
          if (!swallowClick.current) setOffset(0);
          swallowClick.current = false;
        }}
        style={shown > 0 ? { transform: `translateX(${-shown}px)` } : undefined}
        className={cn("h-full", !dragging && "transition-transform", className)}
      >
        {children}
      </div>
      {shown > 0 && (
        <button
          type="button"
          aria-label={label}
          onClick={() => {
            setOffset(0);
            onDelete();
          }}
          style={{ width: shown }}
          className="absolute inset-y-0 right-0 flex flex-col items-center justify-center gap-1 overflow-hidden bg-danger text-xs font-medium text-danger-fg"
        >
          <Trash2 size={18} />
          Delete
        </button>
      )}
    </div>
  );
}
