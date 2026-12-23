/** A card with its own hide/show button. Hidden cards stay mounted, so nothing they hold is lost. */
import { useState, type ReactNode } from 'react';
import { Eye, EyeOff } from 'lucide-react';

const storageKey = (id: string): string => `emcee-hidden-${id}`;
const read = (id: string): boolean => {
  try {
    return window.localStorage.getItem(storageKey(id)) === '1';
  } catch {
    return false;
  }
};

export function Hideable({ id, title, children }: { id: string; title: string; children: (hideButton: ReactNode) => ReactNode }) {
  const [hidden, setHidden] = useState(() => read(id));
  const toggle = () => {
    setHidden(!hidden);
    try {
      window.localStorage.setItem(storageKey(id), hidden ? '0' : '1');
    } catch {
      /* storage unavailable: just not remembered */
    }
  };
  return (
    <>
      {hidden ? (
        <section className="panel hidden-card" aria-label={`${title} (hidden)`}>
          <h2>{title}</h2>
          <button type="button" className="btn small" aria-label={`Show ${title.toLowerCase()}`} onClick={toggle}><Eye size={14} /> Show</button>
        </section>
      ) : null}
      <div className="card-slot" hidden={hidden}>
        {children(
          <button type="button" className="hide-card" aria-label={`Hide ${title.toLowerCase()}`} title={`Hide ${title.toLowerCase()}`} onClick={toggle}><EyeOff size={16} /></button>,
        )}
      </div>
    </>
  );
}
