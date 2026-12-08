import { MinusIcon, PlusIcon } from './icons';

interface Props {
  value: number;
  onChange: (value: number) => void;
  label: string;
  max?: number;
}

/** − [n] + with a typeable number in the middle. Never goes below 1 (removing is a separate action). */
export function QuantityStepper({ value, onChange, label, max = 1000 }: Props) {
  const set = (n: number) => onChange(Math.min(max, Math.max(1, Math.floor(n) || 1)));
  return (
    <div className="stepper">
      <button type="button" className="stepper-btn" onClick={() => set(value - 1)} disabled={value <= 1} aria-label={`Decrease ${label}`}>
        <MinusIcon />
      </button>
      <input
        type="number"
        inputMode="numeric"
        min={1}
        max={max}
        value={value}
        aria-label={label}
        onChange={(e) => set(Number(e.target.value))}
      />
      <button type="button" className="stepper-btn" onClick={() => set(value + 1)} disabled={value >= max} aria-label={`Increase ${label}`}>
        <PlusIcon />
      </button>
    </div>
  );
}
