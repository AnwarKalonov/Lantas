'use client';

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

export type FadeContentEffect = 'fade' | 'focus' | 'develop';

export interface FadeContentProps {
  children?: ReactNode;
  /** Where the reveal starts. `scroll` waits until the block is on screen. */
  trigger?: 'scroll' | 'mount';
  effect?: FadeContentEffect;
  /** Pixels of blur at rest. `true` picks a small default. */
  blur?: boolean | number;
  /** Seconds. */
  duration?: number;
  /** Seconds. */
  delay?: number;
  /** Fraction of the element that must be visible. */
  threshold?: number;
  initialOpacity?: number;
  once?: boolean;
  className?: string;
  style?: CSSProperties;
  onStart?: () => void;
  onComplete?: () => void;
}

/**
 * The one reveal the app uses: opacity, a little blur and 8px of travel.
 * CSS transitions only, so it stays on the compositor and settles exactly
 * where the layout put it. The scroll version watches visibility once.
 */
export default function FadeContent({
  children,
  trigger = 'scroll',
  effect = 'fade',
  blur = false,
  duration = 0.6,
  delay = 0,
  threshold = 0.1,
  initialOpacity = 0,
  once = true,
  className = '',
  style,
  onStart,
  onComplete
}: FadeContentProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(trigger === 'mount');
  const [reduce, setReduce] = useState(false);

  useEffect(() => {
    setReduce(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
  }, []);

  useEffect(() => {
    if (trigger !== 'scroll' || shown) return undefined;
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setShown(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      entries => {
        if (!entries.some(entry => entry.isIntersecting)) return;
        setShown(true);
        observer.disconnect();
      },
      { threshold }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [trigger, shown, threshold]);

  useEffect(() => {
    if (!shown) return undefined;
    onStart?.();
    const ms = reduce ? 0 : Math.round((duration + delay) * 1000);
    const timer = window.setTimeout(() => onComplete?.(), ms);
    return () => window.clearTimeout(timer);
    // The callbacks are report-only; re-running on their identity would restart the reveal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, reduce, duration, delay]);

  const px = typeof blur === 'number' ? blur : blur ? 6 : 0;
  const hidden: CSSProperties = {
    opacity: initialOpacity,
    filter: px ? `blur(${px}px)` : undefined,
    transform:
      effect === 'focus'
        ? 'scale(1.02)'
        : effect === 'develop'
          ? 'translateY(10px)'
          : 'translateY(8px)'
  };
  const visible: CSSProperties = {
    opacity: 1,
    filter: px ? 'blur(0px)' : undefined,
    transform: 'none'
  };
  const seconds = reduce ? 0 : duration;

  return (
    <div
      ref={ref}
      className={className}
      style={{
        ...(shown ? visible : hidden),
        transition: `opacity ${seconds}s cubic-bezier(.22,.61,.36,1) ${reduce ? 0 : delay}s, filter ${seconds}s cubic-bezier(.22,.61,.36,1) ${reduce ? 0 : delay}s, transform ${seconds}s cubic-bezier(.22,.61,.36,1) ${reduce ? 0 : delay}s`,
        willChange: shown ? 'auto' : 'opacity, filter, transform',
        ...style
      }}
    >
      {children}
    </div>
  );
}
