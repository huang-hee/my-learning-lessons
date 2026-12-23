import { useState } from 'react';

export function Disclosure({ title, children }: { title: string; children: string }) {
  const [open, setOpen] = useState(true);
  return (
    <section>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {title}
      </button>
      {open && <p>{children}</p>}
    </section>
  );
}
