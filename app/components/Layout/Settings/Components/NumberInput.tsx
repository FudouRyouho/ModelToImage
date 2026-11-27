import { useId } from 'react';
import type React from 'react';
import { Input } from '@headlessui/react';
import { RotateCcw } from 'lucide-react';
import useNotification from '../../Notifications/Utils/useNotification';
import type { NotificationType } from '~/store/NotificationsSlice';
import UIButtons from '../../UI/UI-Button';

interface IProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  onReset: () => void;
  min?: number;
  max?: number;
  step?: number;
  className?: string;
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
  min,
  max,
  step = 1,
  className = '',
  notifyOnReset,
}) => {
  const id = useId();
  const handleAddNotification = useNotification();

  const handleReset = () => {
    onReset();
    if (notifyOnReset) {
      handleAddNotification(notifyOnReset.type, notifyOnReset.message);
    }
  };

  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <label htmlFor={id} className="text-sm">
        {label}
      </label>
      <Input
        id={id}
        type="number"
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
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
