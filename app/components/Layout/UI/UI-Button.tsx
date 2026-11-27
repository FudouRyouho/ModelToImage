import { Button } from '@headlessui/react';
import { Loader } from 'lucide-react';
import type React from 'react';

type UIButtonsType = 'combined' | 'icon' | 'normal';
type UIButtonsVariant = 'primary' | 'secondary';

interface IProps {
  type?: UIButtonsType;
  variant?: UIButtonsVariant;
  text?: string;
  ariaLabel?: string;
  icon?: React.ElementType;
  iconSize?: number;
  className?: string;
  onClick?: () => void;
  switcher?: boolean;
  switcherText?: string;
}

const typeStyles: Record<UIButtonsType, Record<UIButtonsVariant, string>> = {
  normal: {
    primary:
      'mti-legacy-button mti-legacy-button--primary group inline-flex items-center justify-center px-4 py-2',
    secondary:
      'mti-legacy-button group inline-flex items-center justify-center px-4 py-2',
  },
  icon: {
    primary:
      'mti-legacy-button mti-legacy-button--primary group inline-flex items-center justify-center w-10 h-10',
    secondary:
      'mti-legacy-button group inline-flex items-center justify-center w-10 h-10',
  },
  combined: {
    primary: '',
    secondary: '',
  },
};

const iconStyles: Record<UIButtonsVariant, string> = {
  primary:
    'transition-transform duration-200 ease-in-out group-hover:scale-110',
  secondary: 'transition-all duration-300 group-hover:scale-110',
};

const textStyle: Record<UIButtonsVariant, string> = {
  primary: 'transition-colors duration-300',
  secondary: 'transition-colors duration-300',
};

const UIButtons: React.FC<IProps> = ({
  type = 'normal',
  variant = 'primary',
  text,
  ariaLabel,
  icon: Icon,
  iconSize = 20,
  className = '',
  onClick,
  switcher = false,
  switcherText,
}) => {
  return (
    <Button
      aria-label={ariaLabel}
      className={`${typeStyles[type][variant]} ${className}`}
      onClick={onClick}
      disabled={switcher}
    >
      {switcher ? (
        <Loader className="animate-spin" size={iconSize} />
      ) : Icon ? (
        <Icon className={iconStyles[variant]} size={iconSize} />
      ) : null}
      {switcher ? (
        switcherText
      ) : text ? (
        <span className={textStyle[variant]}>{text}</span>
      ) : null}
    </Button>
  );
};

export default UIButtons;
