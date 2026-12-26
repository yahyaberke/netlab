import { useEffect, useReducer, useRef } from 'react';
import { create } from 'zustand';
import { net } from '../store';

/** Her animasyon karesinde artan sayaç */
export const useTicker = create<{ frame: number }>(() => ({ frame: 0 }));

export function useFrame() {
  return useTicker((s) => s.frame);
}

/** Motor durumu değiştiğinde (en fazla `hz` kez/sn) yeniden çizer */
export function useNetVersion(hz = 4) {
  const [, force] = useReducer((x: number) => x + 1, 0);
  const last = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const unsub = net.subscribe(() => {
      const now = performance.now();
      const gap = 1000 / hz;
      if (now - last.current >= gap) {
        last.current = now;
        force();
      } else if (!timer.current) {
        timer.current = setTimeout(() => {
          timer.current = null;
          last.current = performance.now();
          force();
        }, gap - (now - last.current));
      }
    });
    return () => { unsub(); if (timer.current) clearTimeout(timer.current); };
  }, [hz]);
  return net.version;
}

export function useInterval(fn: () => void, ms: number) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const id = setInterval(() => ref.current(), ms);
    return () => clearInterval(id);
  }, [ms]);
}
