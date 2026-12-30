# Event routes and wristbands

The counter reservation check can reserve a route for an entire booking and show its colour swatch, colour name, route, departure and guest count before attendance is saved. The Coco limit applies to the whole event, across departures and counters. A booking that cannot fit goes to the overflow route as a whole; groups are never split to fill a remaining space.

## Configuration

Use Settings / Control Panel → Counters → **Event routes and wristband colours** (`EVENT_ROUTING_RULES`). The default is an empty array, so existing counters retain their usual behaviour. Saving configuration takes effect on the next routing request.

Each event has a stable ID, date, product IDs, timezone, departures and ordered routes. Routes before the final route have a positive capacity; the final overflow route has `capacity: null`. Each route needs a colour name and six-digit hex value for every departure that can use it. Missing colours block assignment rather than inventing a wristband colour. Colours already assigned to a booking are preserved if settings later change.

Confirmed NYE colours: 17:00 stays together on Coco with neon blue; 19:30 uses yellow for Coco and pink for Aura. Places for the early group count against Coco's shared 150-person limit before those guests check in. A later check-in cannot consume those protected places. A fixed departure is never automatically split or sent to its overflow route.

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

- The reservation check assigns or confirms the wristband before staging attendance. The saved assignment revision travels with the attendance draft. A changed or missing revision rejects check-in and requires the operator to check the colour again.
- PostgreSQL serializes allocation and attendance/release for the same event. Concurrent staff members cannot independently consume the same remaining capacity.
- Booking cancellation, merging, moving dates or reducing guests never silently recycles potentially issued wristbands. The previous reservation keeps its capacity until a manager reviews it.
- Held reservations appear in the counter. A manager can release one only after confirming that no wristbands remain with the guests, recording a reason, and using the current revision. A booking with recorded attendees cannot release its capacity.
- Route or departure corrections also refuse to move recorded attendees. Before changing an unvisited booking's existing reservation, the manager must explicitly confirm that no previous wristbands remain with its guests. Normal repeated check-in preserves the saved assignment.
- Unknown or unexpected booking times remain visible for resolution. The system does not move legacy 21:00 bookings into another departure.
- `GET /api/counters/event-overview?date=YYYY-MM-DD&productId=ID` reports canonical active booking and guest totals, attended totals and departure counts without creating a counter or reserving wristbands. All products in a shared event must be accessible to the caller.

These actions preserve the existing booking product/account permission checks. Manual reassignment and release additionally require a manager role. WhatsApp automation, customer bookings and payment rules are not changed by enabling routing.

## Release and recovery

The migration adds assignment and append-only history tables. Rollback refuses to drop non-empty routing/history data. Application deployment uses the normal immutable GitHub Actions artifact and managed deployment; no live-host builds or manual release-directory edits are needed. To suspend new event routing, disable the rule while preserving the tables and audit history. Re-enabling the same event resumes its durable reservations.

The isolated PostgreSQL integration test verifies shared capacity across simultaneous departures, whole groups, retries, canonical/zero-guest exclusions, stale source/revision rejection, audit rollback, release tombstones and the check-in/release race. It creates and removes only its own synthetic local database and never creates production bookings or sends customer messages.
