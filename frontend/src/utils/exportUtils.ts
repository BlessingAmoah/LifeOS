import type { Habit } from '../hooks/useHabits';
import { habitExportStats } from './habitSchedule';

/**
 * Export utilities for file downloads
 */

export const downloadBlob = (blob: Blob, filename: string) => {
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = filename;
  link.style.visibility = 'hidden';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

/**
 * Export data to CSV
 */
export const exportToCSV = (data: any[], filename: string, headers?: string[]) => {
  if (!data.length) throw new Error('No data to export.');

  // Get headers from first object if not provided
  const csvHeaders = headers || Object.keys(data[0]);
  
  // Create CSV content
  const csvContent = [
    csvHeaders.join(','), // Header row
    ...data.map(row => 
      csvHeaders.map(header => {
        const value = row[header];
        // Handle arrays, objects, and null/undefined
        if (Array.isArray(value)) {
          return `"${value.join('; ')}"`;
        }
        if (value === null || value === undefined) {
          return '';
        }
        // Escape quotes and wrap in quotes if contains comma
        const stringValue = String(value).replace(/"/g, '""');
        return stringValue.includes(',') || stringValue.includes('\n') 
          ? `"${stringValue}"` 
          : stringValue;
      }).join(',')
    )
  ].join('\n');

  // Create blob and download
  downloadBlob(new Blob([csvContent], { type: 'text/csv;charset=utf-8;' }), `${filename}.csv`);
};

/**
 * Export data to PDF (simple text-based PDF using jsPDF)
 */
export const exportToPDF = async (
  title: string,
  data: any[],
  columns: { key: string; label: string }[],
  filename: string,
  orientation: 'portrait' | 'landscape' = 'portrait',
) => {
  if (!columns.length) throw new Error('No columns to export.');
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation });

  doc.setFontSize(16);
  doc.text(title, 14, 15);
  doc.setFontSize(10);
  doc.text(`Exported on: ${new Date().toLocaleDateString()}`, 14, 22);

  const margin = 14;
  const lineHeight = 5;
  const rowGap = 2;
  const bottom = doc.internal.pageSize.getHeight() - margin;
  const columnWidth = (doc.internal.pageSize.getWidth() - 2 * margin) / columns.length;
  let y = 30;
  const wrap = (text: string): string[] => doc.splitTextToSize(text, columnWidth - 3);
  const draw = (cells: string[][], offset: number, lines: number) => {
    cells.forEach((cell, index) => {
      cell.slice(offset, offset + lines).forEach((line, lineIndex) => {
        if (line) doc.text(line, margin + index * columnWidth, y + lineIndex * lineHeight);
      });
    });
    y += lines * lineHeight;
  };
  const drawHeadings = () => {
    doc.setFont('helvetica', 'bold');
    const cells = columns.map(col => wrap(col.label));
    draw(cells, 0, Math.max(...cells.map(cell => cell.length)));
    y += rowGap;
    doc.setFont('helvetica', 'normal');
  };
  const newPage = () => {
    doc.addPage();
    y = margin;
    drawHeadings();
  };
  const room = () => Math.floor((bottom - y) / lineHeight);
  drawHeadings();
  for (const row of data) {
    const cells = columns.map(col => {
      const value = row[col.key];
      return wrap(Array.isArray(value) ? value.join('; ') : String(value ?? ''));
    });
    const rowLines = Math.max(...cells.map(cell => cell.length));
    if (rowLines > room()) newPage();
    for (let offset = 0; offset < rowLines;) {
      const lines = Math.min(rowLines - offset, room());
      draw(cells, offset, lines);
      offset += lines;
      if (offset < rowLines) newPage();
    }
    y += rowGap;
  }

  doc.save(`${filename}.pdf`);
};

/**
 * Export journals to CSV
 */
export const exportJournalsToCSV = (journals: any[]) => {
  const data = journals.map(j => ({
    'Date': j.created_at?.split('T')[0] || '',
    'Title': j.title || '',
    'Category': j.category || '',
    'Mood': j.mood || '',
    'Tags': j.tags?.join('; ') || '',
    'Content': j.content?.substring(0, 200) || '',
  }));
  exportToCSV(data, 'journals-export');
};

/**
 * Export tasks to CSV
 */
export const exportTasksToCSV = (tasks: any[]) => {
  const data = tasks.map(t => ({
    'Title': t.title || '',
    'Status': t.status || '',
    'Priority': t.priority || '',
    'Due Date': t.due_date || '',
    'Description': t.description?.substring(0, 200) || '',
  }));
  exportToCSV(data, 'tasks-export');
};

/**
 * Export habits to CSV
 */
const habitExportColumns = ['Name', 'Category', 'Frequency', 'Scheduled Date', 'Weekly Success Rate', 'Total Completions'];

export function habitExportRows(habits: Habit[], today: string) {
  return habits.map(habit => {
    const frequency = habit.frequency ?? 'daily';
    const { weeklySuccessRate, totalCompletions } = habitExportStats(habit, habit.calendarDataWithStatus, today);
    return {
      'Name': habit.name,
      'Category': habit.category ?? '',
      'Frequency': habit.recurring === false ? 'One-time' : frequency[0].toUpperCase() + frequency.slice(1),
      'Scheduled Date': habit.scheduled_on ?? '',
      'Weekly Success Rate': weeklySuccessRate,
      'Total Completions': totalCompletions,
    };
  });
}

export function exportHabitsToCSV(habits: Habit[], today: string) {
  exportToCSV(habitExportRows(habits, today), 'habits-export', habitExportColumns);
}

export function exportHabitsToPDF(habits: Habit[], today: string) {
  return exportToPDF('Habits', habitExportRows(habits, today),
    habitExportColumns.map(label => ({ key: label, label })), 'habits-export');
}

/**
 * Export health logs to CSV
 */
export const exportHealthLogsToCSV = (logs: any[]) => {
  const data = logs.map(l => ({
    'Date': l.logged_on || '',
    'Sleep Hours': l.sleep_hours || '',
    'Water (L)': l.water_liters ?? '',
    'Steps': l.steps ?? '',
    'Move (active kcal)': l.active_energy_kcal ?? '',
    'Exercise Minutes': l.exercise_minutes ?? '',
    'Stand Hours': l.stand_hours ?? '',
    'Healthy Meals Rating (1–5)': l.healthy_meals_rating ?? '',
    'Walk': l.walked ? 'Yes' : '',
    'Walking Minutes': l.walking_minutes ?? '',
    'Gym': l.gym ? 'Yes' : '',
    'Gym Minutes': l.gym_minutes ?? '',
    'Stretch or mobility': l.mobility ? 'Yes' : '',
    'Energy Level': l.energy_level || '',
    'Exercise': l.exercise || '',
    'Weight': l.weight || '',
    'Heart Rate': l.heart_rate || '',
    'Blood Pressure': l.blood_pressure_systolic && l.blood_pressure_diastolic 
      ? `${l.blood_pressure_systolic}/${l.blood_pressure_diastolic}` 
      : '',
    'Mental Health Score': l.mental_health_score || '',
    'Mood': l.mood || '',
    'Stress Level': l.stress_level || '',
    'Notes': l.notes || '',
  }));
  exportToCSV(data, 'health-logs-export');
};

/**
 * Export transactions to CSV
 */
export const exportTransactionsToCSV = (transactions: any[]) => {
  const data = transactions.map(t => ({
    'Date': t.transaction_date || '',
    'Type': t.refund_of_id ? 'refund' : t.allocation_kind ?? t.type ?? '',
    'Amount': t.amount || '',
    'Currency': t.currency || 'USD',
    'Category': t.category || '',
    'Description': t.description || '',
    'Payment Method': t.payment_method || '',
    'Account': t.account || '',
    'Linked Account ID': t.financial_account_id || '',
    'Destination Account ID': t.destination_account_id || '',
    'Original Purchase ID': t.refund_of_id || '',
    'Tags': t.tags?.join('; ') || '',
  }));
  exportToCSV(data, 'transactions-export');
};
