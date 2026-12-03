import { useId, useState } from 'react';
import type React from 'react';
import { Input } from '@headlessui/react';
import { RotateCcw } from 'lucide-react';
import useNotification from '../../Notifications/Utils/useNotification';
import type { NotificationType } from '~/store/NotificationsSlice';
import UIButtons from '../../UI/UI-Button';
import { clampToRange, parseNumberInput } from '~/config/configRanges';
import type { NumericRange } from '~/config/configRanges';

interface IProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  onReset: () => void;
  range?: NumericRange;
  min?: number;
  max?: number;
  step?: number;
  className?: string;
  disabled?: boolean;
  notifyOnReset?: {
    type: NotificationType;
    message: string;
  };
}

const NumberInput: React.FC<IProps> = ({
  label,
  value,
  onChange,
  onReset,
  range,
  min: minProp,
  max: maxProp,
  step: stepProp,
  className = '',
  disabled = false,
  notifyOnReset,
}) => {
  const min = range?.min ?? minProp;
  const max = range?.max ?? maxProp;
  const step = range?.step ?? stepProp ?? 1;
  const id = useId();
  // Draft text while editing so out-of-range typing (e.g. "4" on the way to
  // "45") is not clamped mid-keystroke; committed clamped on blur.
  // `base` is the store value the draft was made against; if the value later
  // changes externally (e.g. Reset) the draft is stale and ignored.
  const [draftState, setDraft] = useState<{
    text: string;
    base: number;
  } | null>(null);
  const draft =
    draftState && draftState.base === value ? draftState.text : null;
  const handleAddNotification = useNotification();

  const handleReset = () => {
    setDraft(null);
    onReset();
    if (notifyOnReset) {
      handleAddNotification(notifyOnReset.type, notifyOnReset.message);
    }
  };

  return (
    <div className={`mti-settings-row ${className}`}>
      <label htmlFor={id} className="text-sm">
        {label}
      </label>
      <Input
        id={id}
        type="number"
        value={draft ?? value}
        onChange={(e) => {
          const raw = e.target.value;
          const parsed = parseNumberInput(raw, range);
          // Empty or non-numeric input keeps the previous value.
          setDraft({
            text: raw,
            base: parsed.kind === 'live' ? parsed.value : value,
          });
          if (parsed.kind === 'live') onChange(parsed.value);
        }}
        onBlur={() => {
          const text = draft;
          setDraft(null);
          if (text === null) return;
          const parsed = parseNumberInput(text);
          if (parsed.kind !== 'live' || !range) return;
          const next = clampToRange(range, parsed.value, value);
          // Only commit when the draft is dirty (differs from the store).
          if (next !== value) onChange(next);
        }}
        disabled={disabled}
        min={min}
        max={max}
        step={step}
        className="mti-settings-input w-24"
      />
      <UIButtons
        ariaLabel={`Reset ${label}`}
        variant="secondary"
        onClick={handleReset}
        icon={RotateCcw}
      />
    </div>
  );
};

export default NumberInput;
