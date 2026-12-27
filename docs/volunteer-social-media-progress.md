# Social Media volunteer progress

Social Media stays retain five milestones. Video delivery replaces the guide's
customer-review milestone. Guide targets and historical review records are unchanged.

## Delivery credit

- The saved video rate defaults to 16 videos per four weeks (28 calendar days).
  Whole-stay and expected-to-date targets are prorated and rounded upward.
  Managers can edit the rate or an exact whole-stay total from **Edit targets**.
- A ready-to-publish or published idea earns one credit for its recorded producer
  when it has a final video asset. Publishing it on several platforms does not
  add credits. Archived ideas, incomplete production and photos-only posts are excluded.
- Production start determines the original stay. New work after departure may
  count under an approved extension when it does not belong to another recorded
  stay. Where several approved extensions overlap, the most recent stay takes
  priority. If production start is unavailable, the delivery date is used. Delivery uses the ready timestamp, falling
  back to the publication timestamp on older records. Dates use Europe/Warsaw.
- Delivery before the departure date counts normally. Under **Video Delivery
  Deadline**, another authorized manager can approve an extended date and reason.
  That date includes the whole local day. The original stay and quota do not move.
  Approval can be removed, and edits require the current stay revision.
- An extension is bound to the stay's saved arrival/departure dates. Changing
  those dates invalidates it. A video belongs to its production stay and cannot
  also count toward a subsequent stay. Current archived status still excludes it.
- Deadline decisions are retained in the stay revision snapshots and audit log,
  including the actor, time, reason and date. Volunteers can see their evidence
  and approved deadline but cannot approve their own extension.

## Shift credit

Confirmed, completed Social Media role assignments within activity shifts count
toward the Social Media shift commitment. Selected standalone Social Media shift
types also count, if configured. One physical shift earns at most one credit even
when the person holds several roles. Cleaning has its own milestone and is excluded
from this count. Existing attendance evidence, schedule publication and swap identity
checks remain required.

## Staff group invitations

Background sender contexts now resolve the current active account role from the
database before the staff invitation administrator/owner guard runs. Existing
module permissions, documented consent, template approval, approval identity,
deduplication and dispatch-time revalidation remain in place.

Staff recipient numbers are formatted with the established international phone
library. Consent is checked for both the supplied and canonical number; an opt-out
on either form blocks the send. The account phone value is not rewritten.

No schema migration or historical stay rewrite is required. Existing enabled
invitation settings determine eligible arrivals and due times after deployment.
Already submitted, failed or uncertain provider sends are never automatically replayed.
