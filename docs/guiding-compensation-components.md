# Guiding compensation components

Guiding rates and payment defaults are business configuration in **Settings / Compensation Components**. They are read on each staff-payment calculation, so editing them does not require a deployment. Do not put these values in environment variables or a separate settings store.

The Halloween component starts at **6 PLN per attendee**, copies the regular Pub Crawl Guiding account/category and assignment scopes, and uses the same review-target eligibility and monthly manager override. Its product ID is resolved by the release migration in each database. No new finance category is created.

An explicit guiding component uses its existing Config JSON:

```json
{
  "guideCommission": {
    "products": [{ "productId": 123, "rate": 6 }],
    "settlementComponent": true,
    "reviewTargetRequired": true
  }
}
```

Replace `123` with the configured product ID. `settlementComponent` attributes those earnings to this component so payment lines receive its name and finance defaults. `reviewTargetRequired` applies the existing review-target rule only to Long Term Pub Crawl Guides living in accommodation. The monthly review-payment override releases those earnings to the staff member. The normal settlement routing rules still apply to everyone else. Review thresholds use the existing `requiresReviewTarget` configuration and its current default.

The regular component named **Pub Crawl Guiding** retains both behaviors by default for compatibility. Other existing guiding components remain generic unless explicitly opted in. Each product earning is attributed once; if configured products overlap, the last component in the existing category/name order owns the source. Avoid overlapping product lists.

Introducing a component refreshes unpaid, unallocated periods through the existing ledger reconciliation mechanism. If a period already has a payment or net fund allocation, a new component identity is used only when already present in its saved snapshot. Otherwise that period keeps its historical generic source. This prevents a configuration change from moving recorded payments or allocations. Existing reconciliation controls still apply to changes in money or routing.

The release migration is idempotent, audits the new configuration, preserves existing administrator configuration, and never edits payment or allocation records. Its rollback deliberately preserves the component because financial history can reference it.

## Dated rates and flat daily fees

Per-attendee guiding overrides use the **counter experience date**, including reports spanning two rate periods. Component `guideCommission` configuration can optionally specify inclusive `effectiveStart` / `effectiveEnd` dates. Assignment overrides also respect their existing effective dates; later dated assignments take precedence over earlier ones. Undated legacy configuration retains its existing behavior. Keep unrelated product mappings and fallback rates unchanged when introducing a successor rate.

For example, retain the component's six-PLN rate, end its old assignment on 30 December, add a zero-rate product override for 31 December, and add a seven-PLN product override starting 1 January. Use explicit `guideCommission.products` entries in the assignment config. Expiring a component's own rate requires putting its `effectiveEnd` inside `guideCommission`, not just ending an assignment with empty configuration.

One-off daily fees use the existing **flat** calculation method, a base amount, zero unit amount and matching start/end dates. A Guide-role assignment and a Manager-role assignment are additive for someone holding both roles, regardless of starting time. This release does not change role membership into roster-based eligibility. Existing earning-date staff-type routing still sends applicable volunteer compensation to the Volunteer Fund.

An explicit exception can be configured at component or assignment level:

```json
{"eligibility":{"excludedUserIds":[1]}}
```

Exceptions require an explicit role, staff-type or user assignment, and do not alter the user's account or role memberships. Assignment-level exclusions override component-level exclusions when supplied. A separate user-specific flat component can therefore pay a manager a single agreed amount without also paying the role-based NYE fees. No money is transferred by saving these settings.
