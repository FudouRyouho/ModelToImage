import { Input } from '@headlessui/react';
import { RotateCcw } from 'lucide-react';
import { useId } from 'react';
import type React from 'react';
import * as THREE from 'three';
import useNotification from '../../Notifications/Utils/useNotification';
import type { NotificationType } from '~/store/NotificationsSlice';
import {
  hexStringToSerializableColor,
  type SerializableColor,
} from '~/utils/colorSerialization';
import UIButtons from '../../UI/UI-Button';

interface IProps {
  label: string;
  value: THREE.ColorRepresentation;
  onChange: (color: SerializableColor) => void;
  onReset: () => void;
  className?: string;
  notifyOnReset?: {
    type: NotificationType;
    message: string;
  };
}

const ColorInput: React.FC<IProps> = ({
  label,
  value,
  onChange,
  onReset,
  className = '',
  notifyOnReset,
}) => {
  const id = useId();
  const handleAddNotification = useNotification();

  const colorValue =
    value instanceof THREE.Color ? value : new THREE.Color(value);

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
        type="color"
        value={`#${colorValue.getHexString()}`}
        onChange={(e) => onChange(hexStringToSerializableColor(e.target.value))}
        className="mti-settings-input mti-settings-color w-24"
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

export default ColorInput;
