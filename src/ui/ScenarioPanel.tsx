import { useState } from 'react';
import { SCENARIOS } from '../sim/scenarios';
import { net, runDemo, useStore } from '../store';
import { useInterval } from './hooks';

export function ScenarioPanel() {
  const id = useStore((s) => s.scenarioId);
  const topo = useStore((s) => s.topo);
  const set = useStore((s) => s.set);
  const [open, setOpen] = useState(true);
  const [, tick] = useState(0);
  useInterval(() => tick((x) => x + 1), 700);
  const sc = SCENARIOS.find((s) => s.id === id);
  if (!sc) return null;
  const done = sc.goals.map((g) => { try { return g.check(net, topo); } catch { return false; } });
  const n = done.filter(Boolean).length;
  return (
    <div className={`scn-panel ${open ? '' : 'collapsed'}`}>
      <div className="scn-head" onClick={() => setOpen(!open)}>
        <div>
          <div className="scn-kicker">Senaryo · {sc.level}</div>
          <div className="scn-title">{sc.title}</div>
        </div>
        <div className={`scn-score ${n === sc.goals.length ? 'ok' : ''}`}>{n}/{sc.goals.length}</div>
        <button className="icon-btn" onClick={(e) => { e.stopPropagation(); set({ scenarioId: null }); }} title="Senaryo panelini kapat">✕</button>
      </div>
      {open && (
        <div className="scn-body">
          <p className="scn-sum">{sc.summary}</p>
          <div className="scn-sec">Adımlar</div>
          <ol className="scn-steps">{sc.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
          <div className="scn-sec">Hedefler <span>(simülasyondan otomatik denetlenir)</span></div>
          <ul className="scn-goals">
            {sc.goals.map((g, i) => <li key={i} className={done[i] ? 'ok' : ''}><span>{done[i] ? '✓' : '○'}</span>{g.text}</li>)}
          </ul>
          {sc.demo && <button className="btn sm" onClick={() => runDemo(sc.demo!)}>▶ Örnek trafiği oynat</button>}
        </div>
      )}
    </div>
  );
}
