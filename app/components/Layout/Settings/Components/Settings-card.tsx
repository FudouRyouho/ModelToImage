import type React from 'react';

interface IProps {
  label: string;
  Icon: React.ElementType;
  children: React.ReactNode;
}

const SettingsCard: React.FC<IProps> = ({ label, Icon, children }) => (
  <details
    className="mti-disclosure"
    open={label === 'Output' ? true : undefined}
  >
    <summary>
      <span>
        <Icon className="size-4 inline" /> {label}
      </span>
    </summary>
    <div className="mti-settings-fields">{children}</div>
  </details>
);

export default SettingsCard;
