import { useState } from 'react';
import { CABLES, CABLE_ORDER, CATEGORIES, DEVICES, DEVICE_ORDER } from '../sim/catalog';
import type { CableType } from '../sim/types';
import { useStore } from '../store';
import { DeviceThumb } from './glyphs';

function CableIcon({ type }: { type: CableType | 'auto' }) {
  if (type === 'auto') return <svg width="30" height="16" viewBox="0 0 30 16"><path d="M2,12 C10,12 8,4 16,4 S24,10 28,6" stroke="#cfd8e3" strokeWidth="2" fill="none" strokeDasharray="3 2" /><circle cx="24" cy="5" r="2.5" fill="#ffb547" /></svg>;
  const c = CABLES[type];
  return (
    <svg width="30" height="16" viewBox="0 0 30 16">
      {type !== 'wireless' && <path d="M2,12 C10,12 8,4 16,4 S24,10 28,6" stroke="#05080b" strokeWidth="4.2" fill="none" strokeLinecap="round" />}
      <path d="M2,12 C10,12 8,4 16,4 S24,10 28,6" stroke={c.color} strokeWidth={type === 'wireless' ? 1.8 : 2.4} fill="none" strokeDasharray={c.dash} strokeLinecap="round" />
    </svg>
  );
}

export function Palette() {
  const [q, setQ] = useState('');
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const tool = useStore((s) => s.tool);
  const setTool = useStore((s) => s.setTool);
  const set = useStore((s) => s.set);
  const addDevice = useStore((s) => s.addDevice);
  const ql = q.trim().toLocaleLowerCase('tr');

  const addAtCenter = (type: (typeof DEVICE_ORDER)[number]) => {
    const v = useStore.getState().view;
    const el = document.querySelector('.canvas-wrap') as HTMLElement | null;
    const w = el?.clientWidth ?? 900, h = el?.clientHeight ?? 600;
    const jitter = () => (Math.random() - 0.5) * 120;
    addDevice(type, Math.round(((w / 2 - v.x) / v.k + jitter()) / 10) * 10, Math.round(((h / 2 - v.y) / v.k + jitter()) / 10) * 10);
  };

  return (
    <aside className="palette">
      <div className="pal-tools">
        <button className={`tool-btn ${tool.kind === 'select' ? 'on' : ''}`} onClick={() => setTool({ kind: 'select' })} title="Seçim ve taşıma (Esc)">
          <svg width="16" height="16" viewBox="0 0 16 16"><path d="M3,2 L12,8.5 L8,9.2 L10.4,14 L8.6,14.8 L6.3,10 L3,12.8 Z" fill="currentColor" /></svg>
          Seç
        </button>
        <button className={`tool-btn ${tool.kind === 'pdu' ? 'on' : ''}`} onClick={() => setTool({ kind: 'pdu' })} title="Hızlı PDU: iki cihaz arasında tek ping (P)">
          <svg width="16" height="16" viewBox="0 0 16 16"><rect x="2" y="4" width="12" height="8" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M2.5,4.5 L8,9 L13.5,4.5" stroke="currentColor" strokeWidth="1.3" fill="none" /></svg>
          Hızlı PDU
        </button>
      </div>
      <div className="pal-search">
        <input placeholder="Cihaz ara (ör. switch, ONT, kamera)" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="pal-scroll">
        {CATEGORIES.map((cat) => {
          const items = DEVICE_ORDER.filter((t) => DEVICES[t].category === cat.id).filter((t) => !ql || `${DEVICES[t].tr} ${DEVICES[t].en} ${t}`.toLocaleLowerCase('tr').includes(ql));
          if (!items.length) return null;
          const isClosed = closed[cat.id] && !ql;
          return (
            <section key={cat.id} className="pal-sec">
              <button className="pal-sec-head" onClick={() => setClosed({ ...closed, [cat.id]: !closed[cat.id] })}>
                <span className={`chev ${isClosed ? '' : 'open'}`}>›</span>
                {cat.tr} <small>{cat.en}</small>
                <em>{items.length}</em>
              </button>
              {!isClosed && (
                <div className="pal-grid">
                  {items.map((t) => (
                    <div
                      key={t}
                      className="pal-item"
                      draggable
                      onDragStart={(e) => { e.dataTransfer.setData('application/x-netlab-device', t); e.dataTransfer.effectAllowed = 'copy'; }}
                      onDoubleClick={() => addAtCenter(t)}
                      title={`${DEVICES[t].tr} (${DEVICES[t].en})\n${DEVICES[t].summary}\n\nSürükleyip bırakın veya çift tıklayın.`}
                    >
                      <div className="pal-thumb"><DeviceThumb type={t} size={46} /></div>
                      <div className="pal-names">
                        <b>{DEVICES[t].tr}</b>
                        <small>{DEVICES[t].en} · K{DEVICES[t].osi === 7 ? '1–7' : DEVICES[t].osi}</small>
                      </div>
                      <button className="pal-info" onClick={(e) => { e.stopPropagation(); set({ edu: t }); }} title="Eğitim modu">i</button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          );
        })}
        <section className="pal-sec">
          <div className="pal-sec-head static">Bağlantılar <small>Cables</small></div>
          <div className="pal-cables">
            {(['auto', ...CABLE_ORDER] as (CableType | 'auto')[]).map((c) => {
              const on = tool.kind === 'cable' && tool.cable === c;
              return (
                <button key={c} className={`cable-btn ${on ? 'on' : ''}`} onClick={() => setTool(on ? { kind: 'select' } : { kind: 'cable', cable: c })} title={c === 'auto' ? 'Port türlerine göre uygun kabloyu otomatik seçer' : `${CABLES[c].en}\n${CABLES[c].note}\nAzami uzunluk: ${Number.isFinite(CABLES[c].maxLengthM) ? CABLES[c].maxLengthM + ' m' : 'kapsama alanı'}`}>
                  <CableIcon type={c} />
                  <span>{c === 'auto' ? 'Otomatik' : CABLES[c].tr}</span>
                  <small>{c === 'auto' ? 'Auto' : CABLES[c].en.split(' (')[0]}</small>
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </aside>
  );
}
