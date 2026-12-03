import { useId } from 'react';
import type React from 'react';
import NumberInput from './NumberInput';
import { CONFIG_RANGES, clampToRange } from '~/config/configRanges';

interface IProps {
  aspect: number | null;
  outputRatio: number;
  onChange: (value: number | null) => void;
  onReset: () => void;
}

// Advanced camera aspect: auto (null) follows the output ratio; unchecking
// seeds the override with the current ratio.
const AspectInput: React.FC<IProps> = ({
  aspect,
  outputRatio,
  onChange,
  onReset,
}) => {
  const id = useId();
  const auto = aspect === null;
  const shown = Math.round(outputRatio * 100) / 100;
  return (
    <div className="space-y-2">
      <div className="mti-settings-row">
        <label htmlFor={id} className="text-sm">
          Match output aspect
        </label>
        <input
          id={id}
          type="checkbox"
          checked={auto}
          onChange={() =>
            onChange(auto ? clampToRange(CONFIG_RANGES.aspect, shown, 1) : null)
          }
          className="h-4 w-4"
        />
      </div>
      <NumberInput
        label="Aspect"
        value={aspect ?? shown}
        onChange={onChange}
        onReset={onReset}
        range={CONFIG_RANGES.aspect}
        disabled={auto}
        notifyOnReset={{
          type: 'success',
          message: 'Camera aspect has been reset to default value',
        }}
      />
    </div>
  );
};

export default AspectInput;
