export interface TodayDateRolloverInput {
  selectedDate: string;
  previousTodayKey: string;
  currentTodayKey: string;
}

export function resolveDateAfterLocalDayRollover(input: TodayDateRolloverInput): string {
  const selectedDate = input.selectedDate.trim();
  const previousTodayKey = input.previousTodayKey.trim();
  const currentTodayKey = input.currentTodayKey.trim();

  if (!selectedDate || !previousTodayKey || !currentTodayKey) return selectedDate;
  if (currentTodayKey === previousTodayKey) return selectedDate;

  return selectedDate === previousTodayKey ? currentTodayKey : selectedDate;
}
