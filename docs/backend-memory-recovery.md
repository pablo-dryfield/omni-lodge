# Backend diagnostic retention and memory recovery

The 10 December 2026 incident exposed steadily rising backend heap use on the
2 GiB production host. The API stalled while the operating system swapped pages,
although PM2 still considered its small runtime launcher online. Restarting the
backend restored API readiness. No release rollback was required.

SQL diagnostics stripped Sequelize's `Executing (...)` prefix but not the
`Executed (...)` prefix produced with `benchmark: true`. Distinct transaction
identifiers therefore became distinct, permanently retained query groups.
The defect was reproduced with 5,000 identical statements producing 5,000 groups.
The old process was restarted without a heap snapshot, so this verified leak
mechanism is not proof that it accounted for every retained object.

## Retention

Both prefix forms are removed before grouping. Full query shapes are hashed;
only bounded, independently copied statement snippets are retained. SQL, route
and external-call aggregate maps evict their least recently updated groups.
Recent samples keep their existing separate limits. Business records are never
evicted by these diagnostic limits.

Settings / Control Panel / **Performance & reliability** contains:

| Setting | Default | Behavior |
| --- | ---: | --- |
| Maximum retained diagnostic groups | 1,000 | Per diagnostic aggregate map; adjustable from 100 to 5,000. New updates and snapshots trim to the current limit. |
| Recover excessive backend memory automatically | Enabled | Runs only in the primary production API, after the listener starts. Deployment candidates, local development and separate workers are excluded. |
| Backend memory recovery threshold (MiB) | 1,024 | Adjustable from 512 to 16,384. Tune for actual host capacity; this is not a request-size limit. |

The existing config service supplies defaults, encrypted/audited administration
and synchronization. The primary API refreshes these keys every 30 seconds with
at most one refresh in flight. Failed or stalled refreshes do not block memory
sampling; the last available policy remains active.

## Recovery

The actual backend process samples its own memory every 10 seconds, independently
of PM2's launcher RSS. It uses the larger of RSS and live heap plus external
memory; array buffers are already included in external memory. This also detects
heap pages hidden from RSS by swapping.

After a 120-second startup grace, three consecutive over-limit samples request
one recovery. A normal sample or disabling recovery resets the consecutive count.
Transient peaks alone do not restart the process. Recovery logs a concrete
memory measurement, stops its sampling/refresh timers, stops new HTTP connections
and closes idle connections. It allows current requests and database shutdown
up to 15 seconds, then exits nonzero. The existing managed launcher propagates
the exit and PM2 restarts the same immutable release. No files are built or
modified on the production host.

This is a safety net, not a guarantee against every outage. The primary fix is
bounded retention. A completely blocked event loop can delay an in-process check;
host-level independent API monitoring remains a separate possible improvement.

## Validation

- Regression coverage: both Sequelize prefixes, changing transaction IDs and
  values, unique query shapes, live retention-limit changes and oversized SQL.
- Recovery coverage: startup grace, consecutive checks, swapped-heap/external
  memory, transient recovery, live policy changes, a stalled configuration
  refresh, draining requests and a bounded forced exit.
- Local synthetic stress: 300,000 queries, including 150,000 distinct shapes;
  retained groups remained at 1,000 and post-GC heap stayed about 8.2-8.4 MiB.
  This is an isolated diagnostics test, not a whole-application memory benchmark.
- Required commands: `npm --prefix be run check` and
  `npm --prefix be test -- --runInBand`; the PR also requires the repository's full
  hosted CI and immutable release/deployment verification.
