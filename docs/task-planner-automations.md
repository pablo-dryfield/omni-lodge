# Task Planner automations

Open **Task Planner → Stationary tasks → Automation rules** as a company-wide
administrator or owner. These settings use the existing audited Control Panel
key `TASK_AUTOMATION_RULES`. Deployment leaves the three example rules disabled.
Choose a start date and responsible shift template/role before enabling a rule.

## Booking follow-ups

- **Collect booking phone number** creates one task per matching booking on its
  experience date. Choose the source platform identifiers and, optionally,
  products. Saving a valid phone number completes the task and updates the booking.
  Later ingestion will not erase that number with an empty or masked value.
- **Request customer feedback** creates one task per booking, normally the next
  day. It waits for a valid booking phone number. Staff confirm that they sent an
  invitation for honest feedback; this feature does not send messages.
- Cancellations, an explicit activity-did-not-operate report, and complete
  no-shows waive the relevant pending work. Partial group attendance does not
  waive the entire review follow-up. Contact opt-outs and unavailable contact
  details propagate to linked review tasks. Manual waivers require a reason.

## Staff approval

Select **Staff approval → task templates**, choose eligible staff profiles, and
select one or more standard task templates. Each selected template has an
optional title suffix. For example, `Jamie Example — Equipment handover`.
An empty suffix uses the template name.

Approval is the trigger. Calculate the due date from either arrival or approval,
plus the configured day offset. Ordinary profile edits and repeated processing
do not create another approval event. Revoking and granting approval again is a
separate event; completed history remains recorded. Arrival-based work waits
until an arrival date exists. Existing currently approved users with a recorded
approval timestamp can be included by deliberately selecting an earlier start
date; no historical approval timestamp is invented.

Templates with managed photo approval, attendance, publishing or required
evidence workflows keep their existing controls and cannot be selected here.
Stationary tasks are separate from recurring task generation and payroll.

## Responsibility and history

Tasks stay on their due date when schedules change. Exactly one active, approved
assignee on the configured published shift/role becomes responsible. Missing or
ambiguous matches remain unassigned with a warning. Publishing, reopening,
republishing, swaps and takeovers update responsibility without cloning tasks.
Managers may resolve unassigned work; assistant managers may complete only their
assigned tasks. Product restrictions remain enforced.

Background synchronization runs every minute with a durable, transactional source
queue. Reprocessing is idempotent. **Synchronize** runs a batch immediately;
failed sources appear in diagnostics and can be retried. The existing Control
Panel key `TASK_AUTOMATION_BATCH_SIZE` controls the batch size (default 50).
Saving rule changes takes effect without restarting the application.

Saving a draft or submitted Venue Numbers report with the explicit
activity-did-not-operate note also reconciles existing next-day recurring task
waivers. A corrected report restores only its own automatic waivers, preserving
manual decisions, completed work and evidence. Later task generation retains
the existing no-activity behavior.

The migration preserves task history: rollback refuses to remove tables once
work items exist. No customer or staff messages are sent by the migration or
automation worker.
