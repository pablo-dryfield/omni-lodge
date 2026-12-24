# Task Planner automations

Open **Task Planner → Stationary tasks → Automation rules** as a company-wide
administrator or owner. These settings use the existing audited Control Panel
key `TASK_AUTOMATION_RULES`. Deployment leaves the three example rules disabled.
Choose a start date and responsible shift template/role before enabling a rule.

## Booking follow-ups

- **Collect booking phone number** creates one task per matching booking on its
  experience date. Choose the source platform identifiers and, optionally,
  products. Entering a valid international phone number (`+` followed by country
  code and number) enables completion. Completing the task saves that number to
  the booking in the same transaction. Local numbers without `+` do not satisfy
  the requirement.
  Later ingestion will not erase that number with an empty or masked value.
- **Request customer feedback** creates one task per booking, normally the next
  day. It waits for a valid international booking phone number. Staff upload a
  screenshot of the message they sent; the screenshot replaces the confirmation
  checkbox. The normal image-evidence uploader is used, and this feature does not
  send messages. Existing image rules are reused and made required for these task
  instances; older/custom templates without an image rule receive an upload slot
  automatically. Saved template settings and completed history are preserved.
  Both normal and force completion enforce the phone and uploaded screenshot
  requirements. Links, fabricated image references, or a checkbox cannot replace
  an upload; waivers still require a recorded reason.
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

Attach standard task templates to rules. Staff rules may select several templates;
booking rules select one, with default phone/review templates available for existing
rules. Standard required photo/link evidence is supported through the normal planner.
Templates with specialized cleaning approval, attendance, publishing or roster-derived
evidence keep their separate workflows and cannot be selected here.

Each assigned stationary work item owns one normal dashboard task. It uses the
selected template's points, evidence, completion window, status and progress rules,
including the existing task-score calculation. The Stationary tab manages triggers
and diagnostics, rather than a second completion system. Its Open in dashboard action
opens the same task. Existing required evidence cannot be bypassed through the old
stationary completion endpoint. Custom phone templates require normal completion;
only the default phone task without evidence rules automatically completes when a
valid number exists. Adding evidence to that template disables automatic completion.

Recurring generation remains separate: multiple bookings/approved people can create
several instances of one template for one owner on one date, without colliding with
a recurring task. Source-owned tasks cannot be moved/deleted independently; change
the rule or published shift, or waive with a reason. Evidence and completed history
are preserved across schedule changes.

## Responsibility and history

Tasks stay on their due date when schedules change. Exactly one active, approved
assignee across the selected published shift templates/roles becomes responsible.
Select both weekday and weekend templates in one rule. Several matching assignments
for the same person still produce one task; different matching people remain
unassigned. Saved single-template rules are read compatibly. Missing or
ambiguous matches remain unassigned with a warning. Publishing, reopening,
republishing, swaps and takeovers update responsibility without cloning tasks.
Unassigned work is flagged on the dashboard and remains listed in Stationary tasks
until the schedule provides an owner. Detached unfinished logs are excluded from
individual scores and reminders until reassigned. Managers may resolve unassigned work; assistant managers may complete only their
assigned tasks. Product restrictions remain enforced.

Background synchronization runs every minute with a durable, transactional source
queue. Reprocessing is idempotent. **Synchronize** runs a batch immediately;
failed sources appear in diagnostics and can be retried. The existing Control
Panel key `TASK_AUTOMATION_BATCH_SIZE` controls the batch size (default 50).
Saving rule changes takes effect without restarting the application.

After deploying a synchronization fix, use **Retry failed synchronization** for
sources that reached the five-attempt limit. This resets their retry state and
reruns the existing source identities; completed history and existing tasks stay
intact. The queue acknowledges work only after its transaction commits.

Keep whitespace between a named SQL replacement and a following comparison
operator (`:status = 'completed'`). Without that separation, the current Sequelize
parser leaves the replacement in the SQL and PostgreSQL rejects the colon. The
PostgreSQL CI check in `integration-tests/task-automation-runtime-sql.test.mjs`
executes the actual synchronization, completion and manual-update statements,
including task status transitions, bound JSON and safe replay.

Saving or submitting a Venue Numbers report marked **Didn't operate** immediately
waives matching recurring tasks and booking follow-ups. This also applies when
finalizing a counter automatically submits the report. For example, a Sunday
report waives eligible Monday tasks whether they were generated before or after
submission. Recurring tasks use each template's product and day offset rules.
A corrected report restores only its own automatic waivers, preserving manual
decisions, completed work and evidence.

The migration preserves task history: rollback refuses to remove tables once
work items exist. No customer or staff messages are sent by the migration or
automation worker.
