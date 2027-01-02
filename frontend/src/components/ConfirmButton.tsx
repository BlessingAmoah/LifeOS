import { useState, type ComponentPropsWithoutRef } from 'react';
import ConfirmationDialog from './ConfirmationDialog';
import ShortHelp from './ShortHelp';

type Props = Omit<ComponentPropsWithoutRef<'button'>, 'onClick' | 'type'> & {
  confirmationTitle: string;
  consequence?: string;
  help?: string;
  confirmLabel: string;
  onConfirm: () => void;
};

export default function ConfirmButton({ confirmationTitle, consequence, help, confirmLabel, onConfirm, ...triggerProps }: Props) {
  const [open, setOpen] = useState(false);

  return <>
    <button {...triggerProps} type="button" aria-haspopup="dialog" onClick={event => {
      event.currentTarget.focus({ preventScroll: true });
      setOpen(true);
    }} />
    {open && <ConfirmationDialog title={confirmationTitle} consequence={consequence} help={help && <ShortHelp term="this action">{help}</ShortHelp>} confirmLabel={confirmLabel}
      onCancel={() => setOpen(false)} onConfirm={() => { setOpen(false); onConfirm(); }} />}
  </>;
}
