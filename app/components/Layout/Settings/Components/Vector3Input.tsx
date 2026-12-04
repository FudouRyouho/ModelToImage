import { Input } from '@headlessui/react';
import { RotateCcw } from 'lucide-react';
import { useId } from 'react';
import type React from 'react';
import useNotification from '../../Notifications/Utils/useNotification';
import type { NotificationType } from '~/store/NotificationsSlice';
import { useDispatch } from 'react-redux';
import { resetOption } from '~/store/configSlince';
import UIButtons from '../../UI/UI-Button';
interface IProps {
  label: string;
  value: { x: number; y: number; z: number };
  onChange: (axis: 'x' | 'y' | 'z', value: number) => void;
  path: string;
  className?: string;
  notifyOnReset?: {
    type: NotificationType;
    message: string;
  };
}

const Vector3Input: React.FC<IProps> = ({
  label,
  value,
  onChange,
  path,
  className = '',
  notifyOnReset,
}) => {
  const id = useId();
  const dispatch = useDispatch();

  const handleAddNotification = useNotification();
  const handleReset = () => {
    dispatch(resetOption({ path: path }));
    if (notifyOnReset) {
      handleAddNotification(notifyOnReset.type, notifyOnReset.message);
    }
  };
  const handleResetAxis = (axis: 'x' | 'y' | 'z') => {
    dispatch(resetOption({ path: `${path}.${axis}` }));
    if (notifyOnReset) {
      handleAddNotification(notifyOnReset.type, notifyOnReset.message);
    }
  };
  return (
    <div className={`text-center space-y-2 ${className}`}>
      <span id={`${id}-group`} className="text-sm">
        {label}
      </span>
      <div className="grid grid-cols-1 gap-2">
        {(['x', 'y', 'z'] as const).map((axis) => (
          <div key={axis} className="flex items-center justify-start gap-2">
            <label htmlFor={`${id}-${axis}`} className="text-xs w-6">
              <span className="sr-only">{label} </span>
              {axis.toUpperCase()}
            </label>
            <Input
              id={`${id}-${axis}`}
              type="number"
              value={value[axis]}
              onChange={(e) => onChange(axis, Number(e.target.value))}
              className="mti-settings-input w-24"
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
