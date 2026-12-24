import type { Transaction } from 'sequelize';
import { isDidNotOperateNote } from '../constants/nightReports.js';
import type NightReport from '../models/NightReport.js';
import { reconcileNightReportTaskWaiversForReport } from './assistantManagerTaskWaiverService.js';
import { synchronizeTasksForActivity } from './taskAutomationService.js';

export async function synchronizeNightReportTasks(
  report: NightReport,
  transaction: Transaction,
  event: 'save' | 'submit' | 'restore',
): Promise<void> {
  await reconcileNightReportTaskWaiversForReport(report, {
    mode: event === 'restore' ? 'restore' : 'sync',
    transaction,
  });
  // Edits can also undo a waiver. A status-only submission needs booking
  // synchronization only when the activity explicitly didn't operate.
  if (event !== 'submit' || isDidNotOperateNote(report.notes)) {
    await synchronizeTasksForActivity(report.activityDate, report.counter?.productId ?? null, transaction);
  }
}
