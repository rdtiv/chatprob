import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MODE_CARDS, labStepperLabel } from '../../lib/coachCopy';

// The phone form of the lab tabs: one button, "Lab 2 of 4 · Decide", that
// opens a menu of every lab. Up and Down move through the list, Home and End
// jump to its ends, Escape closes it and hands focus back to the button.
export default function LabStepper({ mode, onSelect }) {
  const [open, setOpen] = useState(false);
  const [top, setTop] = useState(0);
  const buttonRef = useRef(null);
  const menuRef = useRef(null);
  const menuId = useId();
  const currentIndex = Math.max(0, MODE_CARDS.findIndex((lab) => lab.mode === mode));

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  };

  // The header clips its children, so the menu is drawn outside it, pinned
  // just under the header's bottom edge.
  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const header = buttonRef.current?.closest('.chat-header');
      const rect = (header || buttonRef.current)?.getBoundingClientRect();
      if (rect) setTop(Math.round(rect.bottom));
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const items = menuRef.current?.querySelectorAll('[role="menuitemradio"]');
    items?.[currentIndex]?.focus();
    const onPointerDown = (event) => {
      if (menuRef.current?.contains(event.target) || buttonRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open, currentIndex]);

  const onMenuKeyDown = (event) => {
    const items = Array.from(menuRef.current?.querySelectorAll('[role="menuitemradio"]') || []);
    if (items.length === 0) return;
    const at = items.indexOf(document.activeElement);
    let next = null;
    if (event.key === 'ArrowDown') next = (at + 1) % items.length;
    else if (event.key === 'ArrowUp') next = (at - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    } else if (event.key === 'Tab') {
      // Hand focus back to the button first and let the key do its normal
      // work, so Tab carries on through the header in reading order.
      close();
      return;
    }
    if (next == null) return;
    event.preventDefault();
    items[next].focus();
  };

  return (
    <div className="lab-stepper">
      <button
        ref={buttonRef}
        type="button"
        className="lab-stepper-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span className="lab-stepper-label">{labStepperLabel(mode)}</span>
        <svg className="lab-stepper-caret" viewBox="0 0 12 12" aria-hidden="true" focusable="false">
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && typeof document !== 'undefined' && createPortal(
        <div
          ref={menuRef}
          id={menuId}
          className="lab-stepper-menu"
          role="menu"
          aria-label="All labs"
          style={{ top }}
          onKeyDown={onMenuKeyDown}
        >
          {MODE_CARDS.map((lab, index) => (
            <button
              key={lab.id}
              type="button"
              role="menuitemradio"
              aria-checked={lab.mode === mode}
              tabIndex={-1}
              className={`lab-stepper-item${lab.mode === mode ? ' is-current' : ''}`}
              onClick={() => {
                close();
                if (lab.mode !== mode) onSelect(lab.mode);
              }}
            >
              <span className="lab-stepper-item-n" aria-hidden="true">{index + 1}</span>
              <span className="lab-stepper-item-text">
                <span className="lab-stepper-item-name">
                  <span className="sr-only">Lab {index + 1}: </span>
                  {lab.label}
                </span>
                <span className="lab-stepper-item-kicker">{lab.kicker}</span>
              </span>
            </button>
          ))}
        </div>,
        document.querySelector('.app-shell') || document.body,
      )}
    </div>
  );
}
