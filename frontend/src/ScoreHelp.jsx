import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export default function ScoreHelp({ label, children, description }) {
  const id = useId();
  const trigger = useRef(null);
  const panel = useRef(null);
  const closeTimer = useRef(null);
  const [open, setOpen] = useState(false);

  function show() {
    clearTimeout(closeTimer.current);
    setOpen(true);
  }

  function close() {
    clearTimeout(closeTimer.current);
    setOpen(false);
  }

  function scheduleClose() {
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setOpen(false), 140);
  }

  useEffect(() => () => clearTimeout(closeTimer.current), []);

  useLayoutEffect(() => {
    if (!open) return;
    const anchor = trigger.current.getBoundingClientRect();
    const pop = panel.current;
    const { width, height } = pop.getBoundingClientRect();
    const left = Math.max(8, Math.min(anchor.left + (anchor.width - width) / 2, window.innerWidth - width - 8));
    const top = anchor.bottom + height + 16 <= window.innerHeight
      ? anchor.bottom + 8
      : Math.max(8, anchor.top - height - 8);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function dismissOutside(event) {
      if (!trigger.current?.contains(event.target) && !panel.current?.contains(event.target)) close();
    }
    function dismissWithEscape(event) {
      if (event.key !== 'Escape') return;
      if (panel.current?.contains(document.activeElement)) trigger.current?.focus();
      close();
    }
    function dismissOnScroll(event) {
      if (!panel.current?.contains(event.target)) close();
    }
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('keydown', dismissWithEscape);
    document.addEventListener('scroll', dismissOnScroll, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('keydown', dismissWithEscape);
      document.removeEventListener('scroll', dismissOnScroll, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  return (
    <>
      <button
        type="button"
        className="score-help-trigger"
        ref={trigger}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onFocus={show}
        onBlur={scheduleClose}
        onPointerEnter={(event) => {
          if (event.pointerType !== 'touch') show();
        }}
        onPointerLeave={scheduleClose}
        onClick={(event) => {
          event.stopPropagation();
          show();
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Tab' || event.shiftKey) return;
          const link = panel.current?.querySelector('a');
          if (!link) return;
          event.preventDefault();
          link.focus();
        }}
      >
        {children}
      </button>
      {open && createPortal(
        <div
          className="score-help"
          id={id}
          ref={panel}
          role="note"
          onFocus={show}
          onBlur={scheduleClose}
          onPointerEnter={show}
          onPointerLeave={scheduleClose}
          onClick={(event) => {
            event.stopPropagation();
            if (event.target.closest('a')) close();
          }}
        >
          {description}
        </div>,
        document.body,
      )}
    </>
  );
}
