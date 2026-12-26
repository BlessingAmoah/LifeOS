import { useQuery } from '@tanstack/react-query';
import api from '../services/api';

export type AppointmentStatus = 'scheduled' | 'completed' | 'cancelled';
export type Appointment = {
  id: string;
  title: string;
  appointment_date: string;
  appointment_time: string | null;
  time_zone: string | null;
  location: string | null;
  notes: string | null;
  status: AppointmentStatus;
};

export const appointmentKey = ['immigration-appointments'];

export function useImmigrationAppointments(enabled = true) {
  return useQuery({
    queryKey: appointmentKey,
    queryFn: async ({ signal }) => (await api.get<Appointment[]>('/immigration-appointments', { signal })).data,
    enabled,
  });
}

export function isUpcomingAppointment(item: Appointment, today: string) {
  return item.status === 'scheduled' && item.appointment_date >= today;
}

const appointmentZoneLabels = new Map([
  ['America/Los_Angeles', 'PT'],
  ['America/Denver', 'MT'],
  ['America/Chicago', 'CT'],
  ['America/New_York', 'ET'],
]);

export function formatAppointmentTime({ appointment_time: time, time_zone: zone }: Appointment) {
  if (!time) return '';
  const [hours, minutes] = time.split(':');
  const hour = Number(hours);
  const label = zone ? appointmentZoneLabels.get(zone) ?? zone : '';
  return `${hour % 12 || 12}:${minutes} ${hour < 12 ? 'AM' : 'PM'}${label ? ` ${label}` : ''}`;
}
