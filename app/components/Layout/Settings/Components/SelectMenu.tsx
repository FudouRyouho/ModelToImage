import {
  Label,
  Listbox,
  ListboxButton,
  ListboxOption,
  ListboxOptions,
} from '@headlessui/react';
import { Check, ChevronDown } from 'lucide-react';
import type React from 'react';

interface IProps<T extends string> {
  label: string;
  options: T[];
  value: T;
  onChange: (value: T) => void;
}

// Definimos SelectMenu como React.FC y pasamos IProps<T> como genérico
const SelectMenu = <T extends string>({
  label,
  options,
  value,
  onChange,
}: IProps<T>): React.ReactElement => {
  return (
    <>
      <Listbox value={value} onChange={onChange}>
        <Label as="h4" className="text-sm font-medium">
          {label}
        </Label>
        <ListboxButton className="mti-select-button group relative block w-full">
          {value}
          <ChevronDown className="pointer-events-none absolute top-2.5 right-2.5 size-4 group-data-[active]:rotate-180" />
        </ListboxButton>

        <ListboxOptions
          className="mti-select-options w-[var(--button-width)]"
          anchor="bottom"
          transition
        >
          <div className="w-full p-1">
            {options.map((option) => (
              <ListboxOption
                key={option}
                value={option}
                className="mti-select-option group grid grid-cols-2 text-center cursor-pointer items-center gap-2 rounded-lg py-1.5 px-3 select-none"
              >
                <div className="justify-self-start">{option.toUpperCase()}</div>

                <Check className="invisible size-4 group-data-[selected]:visible justify-self-end" />
              </ListboxOption>
            ))}
          </div>
        </ListboxOptions>
      </Listbox>
    </>
  );
};

export default SelectMenu;
