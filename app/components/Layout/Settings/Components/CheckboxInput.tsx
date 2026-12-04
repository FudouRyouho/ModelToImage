import { RotateCcw } from 'lucide-react';
import { useId } from 'react';
import type React from 'react';
import useNotification from '../../Notifications/Utils/useNotification';
import type { NotificationType } from '~/store/NotificationsSlice';
import UIButtons from '../../UI/UI-Button';

interface IProps {
  label: string;
  helper?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  onReset: () => void;
  notifyOnReset?: {
    type: NotificationType;
    message: string;
  };
}

const CheckboxInput: React.FC<IProps> = ({
  label,
  helper,
  checked,
  onChange,
  onReset,
  notifyOnReset,
}) => {
  const id = useId();
  const helperId = `${id}-helper`;
  const handleAddNotification = useNotification();

  const handleReset = () => {
    onReset();
    if (notifyOnReset) {
      handleAddNotification(notifyOnReset.type, notifyOnReset.message);
    }
  };

  return (
    <div className="space-y-1">
      <div className="mti-settings-row">
        <label htmlFor={id} className="text-sm">
          {label}
        </label>
        <input
          id={id}
          type="checkbox"
          checked={checked}
          aria-describedby={helper ? helperId : undefined}
          onChange={(event) => onChange(event.target.checked)}
          className="h-4 w-4"
        />
        <UIButtons
          ariaLabel={`Reset ${label}`}
          variant="secondary"
          onClick={handleReset}
          icon={RotateCcw}
        />
      </div>
      {helper && (
        <p id={helperId} className="mti-settings-helper">
          {helper}
        </p>
      )}
    </div>
  );
};

export default CheckboxInput;
