import { Input } from '@headlessui/react';
import { RotateCcw } from 'lucide-react';
import { useId, useState } from 'react';
import type React from 'react';
import useNotification from '../../Notifications/Utils/useNotification';
import type { NotificationType } from '~/store/NotificationsSlice';
import { useDispatch } from 'react-redux';
import { resetOption } from '~/store/configSlince';
import UIButtons from '../../UI/UI-Button';
import { clampToRange, parseNumberInput } from '~/config/configRanges';
import type { NumericRange } from '~/config/configRanges';
interface IProps {
  label: string;
  value: { x: number; y: number; z: number };
  onChange: (axis: 'x' | 'y' | 'z', value: number) => void;
  path: string;
  range?: NumericRange;
  className?: string;
  notifyOnReset?: {
    type: NotificationType;
    message: string;
  };
}

interface AxisFieldProps {
  id: string;
  value: number;
  range?: NumericRange;
  onChange: (value: number) => void;
  // Bumped by Reset so a stale draft never hides the restored value.
  resetToken: number;
}

// Without a range the field commits every keystroke (previous behavior). With
// a range it mirrors NumberInput: in-range input applies live, out-of-range
// text stays as a draft and is clamped on blur.
const AxisField: React.FC<AxisFieldProps> = ({
  id,
  value,
  range,
  onChange,
  resetToken,
}) => {
  const [draftState, setDraft] = useState<{
    text: string;
    base: number;
    token: number;
  } | null>(null);
  const draft =
    draftState && draftState.base === value && draftState.token === resetToken
      ? draftState.text
      : null;
  return (
    <Input
      id={id}
      type="number"
      value={draft ?? value}
      min={range?.min}
      max={range?.max}
      step={range?.step}
      onChange={(e) => {
        if (!range) {
          onChange(Number(e.target.value));
          return;
        }
        const raw = e.target.value;
        const parsed = parseNumberInput(raw, range);
        setDraft({
          text: raw,
          base: parsed.kind === 'live' ? parsed.value : value,
          token: resetToken,
        });
        if (parsed.kind === 'live') onChange(parsed.value);
      }}
      onBlur={() => {
        const text = draft;
        setDraft(null);
        if (text === null || !range) return;
        const parsed = parseNumberInput(text);
        if (parsed.kind !== 'live') return;
        const next = clampToRange(range, parsed.value, value);
        if (next !== value) onChange(next);
      }}
      className="mti-settings-input w-24"
    />
  );
};

const Vector3Input: React.FC<IProps> = ({
  label,
  value,
  onChange,
  path,
  range,
  className = '',
  notifyOnReset,
}) => {
  const id = useId();
  const dispatch = useDispatch();

  const handleAddNotification = useNotification();
  const handleReset = () => {
    setResetTokens((tokens) => ({
      x: tokens.x + 1,
      y: tokens.y + 1,
      z: tokens.z + 1,
    }));
    dispatch(resetOption({ path: path }));
    if (notifyOnReset) {
      handleAddNotification(notifyOnReset.type, notifyOnReset.message);
    }
  };
  const [resetTokens, setResetTokens] = useState({ x: 0, y: 0, z: 0 });
  const handleResetAxis = (axis: 'x' | 'y' | 'z') => {
    setResetTokens((tokens) => ({ ...tokens, [axis]: tokens[axis] + 1 }));
    dispatch(resetOption({ path: `${path}.${axis}` }));
    if (notifyOnReset) {
      handleAddNotification(notifyOnReset.type, notifyOnReset.message);
    }
  };
  return (
    <div className={`mti-vector ${className}`}>
      <span id={`${id}-group`} className="text-sm">
        {label}
      </span>
      <div className="grid grid-cols-1 gap-2">
        {(['x', 'y', 'z'] as const).map((axis) => (
          <div key={axis} className="mti-settings-row">
            <label htmlFor={`${id}-${axis}`} className="text-xs w-6">
              <span className="sr-only">{label} </span>
              {axis.toUpperCase()}
            </label>
            <AxisField
              id={`${id}-${axis}`}
              value={value[axis]}
              range={range}
              onChange={(next) => onChange(axis, next)}
              resetToken={resetTokens[axis]}
            />
            <UIButtons
              ariaLabel={`Reset ${label} ${axis.toUpperCase()}`}
              variant="secondary"
              onClick={() => handleResetAxis(axis)}
              icon={RotateCcw}
            />
          </div>
        ))}
      </div>
      <UIButtons
        ariaLabel={`Reset ${label}`}
        className="w-full flex flex-auto justify-center"
        variant="secondary"
        icon={RotateCcw}
        onClick={handleReset}
      />
    </div>
  );
};

export default Vector3Input;
