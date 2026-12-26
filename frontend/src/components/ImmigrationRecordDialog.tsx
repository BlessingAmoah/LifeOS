import type { ComponentProps } from 'react';
import RecordDialog from './RecordDialog';

export default function ImmigrationRecordDialog(props: Omit<ComponentProps<typeof RecordDialog>, 'className'>) {
  return <RecordDialog {...props} className="immigration-record-dialog" />;
}
