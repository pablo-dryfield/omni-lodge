# Event routes and wristbands

Opening the counter reservation check preassigns a durable route and wristband colour to each unassigned booking in that counter's departure. Each customer card shows the colour swatch, colour name and venue, with a matching background tint. There is no separate wristband confirmation popup. Preassignment does not mark attendance. A booking that cannot fit goes to the overflow route as a whole; groups are never split to fill a remaining space.

## Configuration

Use Settings / Control Panel → Counters → **Event routes and wristband colours** (`EVENT_ROUTING_RULES`). The default is an empty array, so existing counters retain their usual behaviour. Saving configuration takes effect on the next routing request.

Each event has a stable ID, date, product IDs, timezone, departures and ordered routes. Routes before the final route have a positive capacity; the final overflow route has `capacity: null`. Each route needs a colour name and six-digit hex value for every departure that can use it. Missing colours block assignment rather than inventing a wristband colour. Colours already assigned to a booking are preserved if settings later change.

Capacity defaults to one event-wide pool across all departures, counters and products. Set `capacityScope: "departure"` only for confirmed non-overlapping venue visits. Each departure then has an independent limit, shared across every counter and product in that departure. Saved reservations remain in their original departure pool until explicitly reviewed/released. The API reports every pool separately; a departure counter displays only its own Coco/Aura capacity chips, without departure guest-total chips.

Confirmed NYE routing: 17:00 stays together on Coco with neon blue; 19:30 uses yellow for Coco and pink for Aura. The owner confirmed the early group leaves Coco before the later group arrives. With departure capacity enabled, early guests do not consume the later group's 150 places. The early group still has its own 150-person limit and cannot be split automatically. Fixed-departure places are protected only within the applicable capacity pool.

NYE setup (enable only after deployment and configuration review):

```json
[
  {
    "id": "nye-2026",
    "enabled": false,
    "date": "2026-12-31",
    "productIds": [32],
    "timeZone": "Europe/Warsaw",
    "departures": ["17:00", "19:30"],
    "capacityScope": "departure",
    "departureRoutes": { "17:00": "coco" },
    "routes": [
      { "key": "coco", "name": "Coco", "capacity": 150, "colours": {
        "17:00": {"name": "Neon Blue", "hex": "#00BFFF"},
        "19:30": {"name": "Yellow", "hex": "#FFEB00"}
      } },
      { "key": "aura", "name": "Aura", "capacity": null, "colours": {
        "19:30": {"name": "Pink", "hex": "#FF4FA3"}
      } }
    ]
  }
]
```

The swatches are screen approximations for recognising the named physical wristbands. Aura needs no 17:00 colour because that departure is fixed to Coco. Do not change the event ID/date/product scope after reservations exist; a different event needs a new ID.

## Check-in and corrections

- The reservation check prepares missing wristbands through an explicit POST when opened or refreshed, using booking creation order. GET reads and preview endpoints never reserve wristbands. Reopening or concurrent preparation preserves existing colours and does not add duplicate history. Existing changed assignments are flagged for manager review instead of being silently recoloured.
- The saved assignment revision still travels with the attendance draft. A changed or missing revision rejects check-in and requires the operator to check the card colour again; no extra popup is shown.
- Full and Partial use the loaded assignment and update the browser's existing attendance draft without HTTP requests. Opening/applying the partial editor preserves the reviewed revision. Routing does not poll or refetch on window focus/reconnect while staff work. Entering Reservation Check or explicitly refreshing loads/prepares current colours; manager colour corrections remain explicit reviewed operations.
- Next and step navigation save the staged attendance through the existing atomic counter finalization endpoint. Returning to setup also saves pending attendance before clearing the local draft. The server rechecks the exact wristband revision and capacity at that save, so a concurrent colour change is refused rather than silently accepted.
- PostgreSQL serializes allocation and attendance/release for the same event. Concurrent staff members cannot independently consume the same remaining capacity.
- Booking cancellation, merging, moving dates or reducing guests never silently recycles potentially issued wristbands. The previous reservation keeps its capacity until a manager reviews it.
- Held reservations appear in the counter. A manager can release one only after confirming that no wristbands remain with the guests, recording a reason, and using the current revision. A booking with recorded attendees cannot release its capacity.
- Route or departure corrections also refuse to move recorded attendees. Before changing an unvisited booking's existing reservation, the manager must explicitly confirm that no previous wristbands remain with its guests. Normal repeated check-in preserves the saved assignment.
- Managers can use the palette icon on a customer card to choose another configured colour and venue for the entire booking, record a reason and confirm that previous bands are no longer held. The dialog keeps the reviewed revision; a concurrent change requires a fresh review. Full venues cannot accept another whole booking. A fixed departure with only one allowed colour/venue has no alternative to select.
- Summary chip drill-downs show the same saved colour tint, swatch/name and venue on attended, no-show and add-on customer cards. Loading Summary only reads stored routing; it does not preassign or recolour bookings. Administrators (including the legacy Administrator spelling) and Owners can be selected as counter managers alongside Managers and Assistant Managers, even without a separate manager shift-role assignment. Existing page/product access and ordinary staff/compensation roles are unchanged.
- Unknown or unexpected booking times remain visible for resolution. The system does not move legacy 21:00 bookings into another departure.
- `GET /api/counters/event-overview?date=YYYY-MM-DD&productId=ID` reports canonical active booking and guest totals, attended totals and departure counts without creating a counter or reserving wristbands. All products in a shared event must be accessible to the caller.

These actions preserve the existing booking product/account permission checks. Manual reassignment and release additionally require a manager role. WhatsApp automation, customer bookings and payment rules are not changed by enabling routing.

## Release and recovery

The migration adds assignment and append-only history tables. Rollback refuses to drop non-empty routing/history data. Application deployment uses the normal immutable GitHub Actions artifact and managed deployment; no live-host builds or manual release-directory edits are needed. To suspend new event routing, disable the rule while preserving the tables and audit history. Re-enabling the same event resumes its durable reservations.

The isolated PostgreSQL integration tests verify both default shared capacity and independent non-overlapping departure pools, whole groups, concurrent allocation, retries, canonical/zero-guest exclusions, stale source/revision rejection, audit rollback, release tombstones, and the check-in/release race. Preassignment also has a reviewed MCP capability with an exact source hash, native permissions and an atomic recovery receipt. Receipt failure rolls back the whole prepared set; lost-response recovery does not repeat allocation. Tests create and remove only their own synthetic local databases and never create production bookings or send customer messages.
