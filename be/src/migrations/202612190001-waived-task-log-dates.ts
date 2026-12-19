import type { QueryInterface } from 'sequelize';

/** Repair the old waived-log early return without reopening tasks or changing evidence/points. */
export async function up({context:q}:{context:QueryInterface}) {
  await q.sequelize.transaction(async transaction => {
    await q.sequelize.query(`WITH affected AS (
      SELECT l.id,l.task_date AS previous_date,l.user_id AS previous_owner,
        i.task_date,i.owner_id,i.booking_id,i.title,i.kind,i.id AS item_id,i.meta AS source_meta
      FROM am_task_logs l JOIN task_automation_items i ON i.task_log_id=l.id
      WHERE l.status='waived' AND i.status='waived'
        AND (l.task_date IS DISTINCT FROM i.task_date OR (i.owner_id IS NOT NULL AND l.user_id IS DISTINCT FROM i.owner_id))
      FOR UPDATE OF l
    ), repaired AS (
      UPDATE am_task_logs l SET task_date=a.task_date,user_id=COALESCE(a.owner_id,l.user_id),
        meta=(COALESCE(l.meta,'{}'::jsonb)-'pushNotificationEvents')||jsonb_build_object(
          'automationItemId',a.item_id::text,'automationKind',a.kind,'automationTitle',a.title,
          'automationBookingId',a.booking_id,'automationPhone',a.source_meta->'guestPhone',
          'automationWaiverReason',COALESCE(a.source_meta->'autoWaiver',a.source_meta->'waiverNote'),
          'automationDetached',a.owner_id IS NULL),updated_at=now()
      FROM affected a WHERE l.id=a.id RETURNING l.id,a.previous_date,a.previous_owner,l.task_date,l.user_id,a.item_id
    ) INSERT INTO audit_logs(actor_id,action,entity,entity_id,meta_json,created_at)
      SELECT NULL,'task-automation.waived-log-repaired','am_task_log',id::text,
        jsonb_build_object('automationItemId',item_id::text,'previousDate',previous_date,'taskDate',task_date,
          'previousOwnerId',previous_owner,'ownerId',user_id,'reason','Align waived dashboard log with its existing automation source'),now()
      FROM repaired`,{transaction});
    // Let the normal rule/permission-aware selector reconcile corrected roster
    // owners after deployment. Completed history is excluded by that selector.
    await q.sequelize.query(`INSERT INTO task_automation_queue(kind,entity_id) VALUES('schedule',0)
      ON CONFLICT(kind,entity_id) DO UPDATE SET revision=task_automation_queue.revision+1,
      attempts=0,error=NULL,updated_at=now()`,{transaction});
  });
}
// Reintroducing mismatched dates would corrupt history; audit records retain the original values.
export async function down() {}
