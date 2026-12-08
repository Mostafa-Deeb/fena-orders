import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { CountryCode } from '../api';
import { flagOf, formatVatRate } from '../lib/format';
import { useCountry } from '../state/country';
import { CheckIcon, ChevronDownIcon, TruckIcon } from './icons';

const SYMBOL = { GBP: '£', EUR: '€' } as const;

/**
 * "Deliver to" picker. A custom listbox rather than a <select>, because a native dropdown can't show the note
 * that the country changes prices and VAT, while checkout uses the account's currency. Keyboard: arrows/Home/End move,
 * Enter/Space choose, Escape closes. Clicking outside closes it.
 */
export function CountrySelect() {
  const { countries, country, setCountry } = useCountry();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const options = useRef<(HTMLLIElement | null)[]>([]);
  const listId = useId();
  const noteId = useId();

  // On open, focus the selected country so the keyboard starts there.
  useEffect(() => {
    if (!open) return;
    const selected = countries.findIndex((c) => c.code === country?.code);
    options.current[Math.max(0, selected)]?.focus();
    const closeOnOutsideClick = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', closeOnOutsideClick);
    return () => document.removeEventListener('mousedown', closeOnOutsideClick);
  }, [open, countries, country?.code]);

  if (!country) return null;

  function close() {
    setOpen(false);
    button.current?.focus();
  }

  function choose(code: CountryCode) {
    setCountry(code);
    close();
  }

  function onKeyDown(e: KeyboardEvent<HTMLUListElement>) {
    const current = options.current.indexOf(document.activeElement as HTMLLIElement);
    const focusAt = (i: number) => options.current[(i + countries.length) % countries.length]?.focus();
    if (e.key === 'ArrowDown') focusAt(current + 1);
    else if (e.key === 'ArrowUp') focusAt(current - 1);
    else if (e.key === 'Home') focusAt(0);
    else if (e.key === 'End') focusAt(countries.length - 1);
    else if (e.key === 'Escape') close();
    else if (e.key === 'Tab') setOpen(false);
    else if ((e.key === 'Enter' || e.key === ' ') && current >= 0) choose(countries[current]!.code);
    else return;
    if (e.key !== 'Tab') e.preventDefault();
  }

  return (
    <div className="country-select" ref={root}>
      <button
        ref={button}
        type="button"
        className="country-button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        <TruckIcon className="country-truck" />
        <span className="country-label">Deliver to</span>{' '}
        <span className="country-flag" aria-hidden="true">{flagOf(country.code)}</span>{' '}
        <span className="country-current">{country.name}</span>
        <ChevronDownIcon className={`chevron${open ? ' is-open' : ''}`} />
      </button>
      {open && (
        <div className="country-menu">
          <p id={noteId} className="country-note">
            Prices and VAT depend on the delivery country. Checkout uses your account’s currency.
          </p>
          <ul role="listbox" id={listId} aria-label="Deliver to" aria-describedby={noteId} onKeyDown={onKeyDown}>
            {countries.map((c, i) => (
              <li
                key={c.code}
                ref={(el) => {
                  options.current[i] = el;
                }}
                role="option"
                aria-selected={c.code === country.code}
                tabIndex={-1}
                onClick={() => choose(c.code)}
              >
                <span className="country-flag" aria-hidden="true">{flagOf(c.code)}</span>
                <span className="country-name">{c.name}</span>
                <span className="muted small">
                  {SYMBOL[c.currency]} {c.currency}, prices incl. {formatVatRate(c.vatRateBps)} VAT
                </span>
                {c.code === country.code && <CheckIcon className="country-check" />}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
