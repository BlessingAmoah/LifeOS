import { useState, type ComponentPropsWithoutRef } from 'react';
import ConfirmationDialog from './ConfirmationDialog';

type Props = Omit<ComponentPropsWithoutRef<'button'>, 'onClick' | 'type'> & {
  confirmationTitle: string;
  consequence: string;
  confirmLabel: string;
  onConfirm: () => void;
};

export default function ConfirmButton({ confirmationTitle, consequence, confirmLabel, onConfirm, ...triggerProps }: Props) {
  const [open, setOpen] = useState(false);

  return <>
    <button {...triggerProps} type="button" aria-haspopup="dialog" onClick={event => {
      event.currentTarget.focus({ preventScroll: true });
      setOpen(true);
    }} />
    {open && <ConfirmationDialog title={confirmationTitle} consequence={consequence} confirmLabel={confirmLabel}
      onCancel={() => setOpen(false)} onConfirm={() => { setOpen(false); onConfirm(); }} />}
  </>;
}
