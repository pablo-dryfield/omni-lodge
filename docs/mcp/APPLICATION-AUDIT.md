# Application audit and coverage review

Source digest: `9071cee383afa17c8d2c49dabf70368679578945d1243b52142429a4585859bc`. Inventory and contract registration do not enable operations or establish production readiness.

All active TS/JS application sources, frontend routes and controls, controller/service call sites, models/relationships, jobs, configuration definitions and native/operations supporting files were scanned. The standalone management server and Go adapter are included. Historical copies, dependencies, tests and compiled output are excluded from active runtime actions.

## Boundary findings

- Current application is one company per deployment/database. There is no existing shared-database company/tenant discriminator. OAuth grants must bind to a configured deployment/company identity; they cannot claim unimplemented multi-tenant isolation.
- Existing object, product, external-partner and restricted reviewer boundaries must run for each operation. Tool discovery is not authorization.
- Existing services own transactions and provider outcomes. A tool wrapper cannot promise rollback of delivered messages, completed charges or public posts.
- SQL Helper, arbitrary database/host controls, secret reveal and personal authentication/signature steps are accounted but excluded. Protocol routes stay under their existing provider authentication.
- UI filters, search, pagination, sorting and export scopes are part of the corresponding operation contract. UI-only disclosure/navigation controls do not create duplicate business tools.
- Event routing supports default event-wide or explicitly configured non-overlapping departure capacity pools, shared across counters and products within each pool. Whole reservations keep stable preassigned colours, protected fixed-route places and durable capacity. The confirmed non-overlapping NYE departures use independent Coco limits of 150, with colour swatches and venue labels on customer cards. Confirmed configuration is 17:00 Neon Blue on Coco, 19:30 Yellow on Coco and Pink on Aura. See docs/event-wristbands.md for enablement and recovery; this audit does not prove a production release.

## Backend modules

| Module | Operations | Eligible | Protocol | Restricted |
| --- | ---: | ---: | ---: | ---: |
| app | 6 | 1 | 5 | 0 |
| finance | 73 | 73 | 0 | 0 |
| accessControl | 1 | 1 | 0 | 0 |
| action | 5 | 5 | 0 | 0 |
| addon | 5 | 5 | 0 | 0 |
| affiliate | 10 | 10 | 0 | 0 |
| assistantManagerTask | 35 | 35 | 0 | 0 |
| bookingBalancePublic | 1 | 0 | 1 | 0 |
| booking | 65 | 65 | 0 | 0 |
| catalog | 1 | 1 | 0 | 0 |
| cerebro | 14 | 14 | 0 | 0 |
| channelCommission | 4 | 4 | 0 | 0 |
| channelNumbers | 4 | 4 | 0 | 0 |
| channelProductPrice | 5 | 5 | 0 | 0 |
| channel | 5 | 5 | 0 | 0 |
| cleaningSubmission | 8 | 8 | 0 | 0 |
| clientError | 2 | 0 | 2 | 0 |
| compensationComponent | 8 | 8 | 0 | 0 |
| competitor | 4 | 4 | 0 | 0 |
| config | 18 | 16 | 0 | 2 |
| counterProduct | 6 | 6 | 0 | 0 |
| counter | 24 | 24 | 0 | 0 |
| counterUser | 6 | 6 | 0 | 0 |
| currency | 6 | 6 | 0 | 0 |
| customerEnquiry | 8 | 8 | 0 | 0 |
| databaseWorkspace | 49 | 0 | 0 | 49 |
| dbBackup | 5 | 1 | 0 | 4 |
| ecwid | 2 | 2 | 0 | 0 |
| emailTemplate | 5 | 5 | 0 | 0 |
| errorMonitoring | 8 | 8 | 0 | 0 |
| gameScore | 2 | 2 | 0 | 0 |
| getYourGuideOutbound | 3 | 3 | 0 | 0 |
| getYourGuide | 36 | 0 | 36 | 0 |
| googleApi | 4 | 2 | 0 | 2 |
| guest | 5 | 5 | 0 | 0 |
| health | 3 | 0 | 3 | 0 |
| integration | 1 | 0 | 1 | 0 |
| inventory | 11 | 11 | 0 | 0 |
| maintenanceCommand | 2 | 2 | 0 | 0 |
| marketing | 5 | 5 | 0 | 0 |
| mcpOAuth | 10 | 0 | 10 | 0 |
| mcp | 1 | 0 | 1 | 0 |
| messageCenter | 63 | 63 | 0 | 0 |
| metaApi | 24 | 20 | 4 | 0 |
| metaReview | 8 | 8 | 0 | 0 |
| migrationAudit | 2 | 2 | 0 | 0 |
| moduleAction | 6 | 6 | 0 | 0 |
| module | 6 | 6 | 0 | 0 |
| nightReport | 25 | 25 | 0 | 0 |
| notification | 5 | 5 | 0 | 0 |
| openBar | 34 | 34 | 0 | 0 |
| page | 5 | 5 | 0 | 0 |
| partner | 50 | 49 | 1 | 0 |
| partnerSales | 10 | 10 | 0 | 0 |
| paymentMethod | 5 | 5 | 0 | 0 |
| performance | 3 | 1 | 0 | 2 |
| productAddon | 5 | 5 | 0 | 0 |
| productAlias | 4 | 4 | 0 | 0 |
| productGroup | 2 | 2 | 0 | 0 |
| productPrice | 4 | 4 | 0 | 0 |
| product | 8 | 8 | 0 | 0 |
| productType | 5 | 5 | 0 | 0 |
| productVideo | 5 | 5 | 0 | 0 |
| promotionTracking | 20 | 20 | 0 | 0 |
| promotionTrackingTest | 2 | 1 | 1 | 0 |
| report | 44 | 44 | 0 | 0 |
| request | 6 | 6 | 0 | 0 |
| requiredAction | 14 | 12 | 0 | 2 |
| reviewCounter | 11 | 11 | 0 | 0 |
| reviewPlatform | 4 | 4 | 0 | 0 |
| review | 28 | 28 | 0 | 0 |
| roleModulePermission | 7 | 7 | 0 | 0 |
| rolePagePermission | 7 | 7 | 0 | 0 |
| schedules | 46 | 46 | 0 | 0 |
| searchConsole | 6 | 6 | 0 | 0 |
| session | 5 | 5 | 0 | 0 |
| shiftRoles | 6 | 6 | 0 | 0 |
| socialGallery | 17 | 17 | 0 | 0 |
| socialMedia | 25 | 25 | 0 | 0 |
| socialPublisher | 12 | 12 | 0 | 0 |
| sqlHelper | 1 | 0 | 0 | 1 |
| staffProfile | 8 | 8 | 0 | 0 |
| storefrontBankTransferOrder | 9 | 9 | 0 | 0 |
| storefrontOngoingCart | 13 | 13 | 0 | 0 |
| storefrontPromotion | 6 | 6 | 0 | 0 |
| storefront | 14 | 14 | 0 | 0 |
| storefrontSavedCart | 7 | 7 | 0 | 0 |
| systemManagement | 2 | 0 | 0 | 2 |
| user | 11 | 9 | 2 | 0 |
| userType | 6 | 6 | 0 | 0 |
| venueCompensationTermRate | 5 | 5 | 0 | 0 |
| venueCompensationTerm | 5 | 5 | 0 | 0 |
| venueNumbers | 3 | 3 | 0 | 0 |
| venue | 6 | 6 | 0 | 0 |
| volunteerAttendanceCheck | 2 | 2 | 0 | 0 |
| volunteerMilestone | 11 | 11 | 0 | 0 |
| websiteEnquiry | 2 | 0 | 2 | 0 |
| whatsappAdmin | 19 | 16 | 1 | 2 |
| whatsappBrief | 3 | 3 | 0 | 0 |
| whatsappTest | 2 | 2 | 0 | 0 |
| codexProductionReadConnectorService | 5 | 0 | 0 | 5 |
| server | 2 | 0 | 2 | 0 |

## Frontend route inventory

| Path | Components | Source |
| --- | --- | --- |
| / | Home | ui/src/components/main/Routes.tsx:149 |
| /guests | Guests | ui/src/components/main/Routes.tsx:150 |
| /bookings | BookingsPage | ui/src/components/main/Routes.tsx:151 |
| /message-center | MessageCenter | ui/src/components/main/Routes.tsx:152 |
| /mcp/connect | McpConnections | ui/src/components/main/Routes.tsx:153 |
| /mcp/connections | McpConnections | ui/src/components/main/Routes.tsx:154 |
| /mcp/actions/:id | McpActionReview | ui/src/components/main/Routes.tsx:155 |
| /bookings/manifest | BookingsManifestPage | ui/src/components/main/Routes.tsx:156 |
| /bookings/payment-links | PaymentLinksPage | ui/src/components/main/Routes.tsx:157 |
| /calendar | AvailabilityCalendar | ui/src/components/main/Routes.tsx:158 |
| /counters | Counters | ui/src/components/main/Routes.tsx:159 |
| /venueNumbers | VenueNumbers | ui/src/components/main/Routes.tsx:160 |
| /channelNumbers | ChannelNumbers | ui/src/components/main/Routes.tsx:161 |
| /marketing | MarketingPage | ui/src/components/main/Routes.tsx:162 |
| /social-media | SocialMediaPage | ui/src/components/main/Routes.tsx:163 |
| /meta-review | MetaReviewPage | ui/src/components/main/Routes.tsx:164 |
| /search-console | SearchConsolePage | ui/src/components/main/Routes.tsx:165 |
| /affiliates | AffiliateLanding | ui/src/components/main/Routes.tsx:166 |
| /partners | PartnersPage | ui/src/components/main/Routes.tsx:167 |
| /requests | RequestsPage | ui/src/components/main/Routes.tsx:168 |
| /customer-enquiries | CustomerEnquiries | ui/src/components/main/Routes.tsx:169 |
| /privacy-policy | PrivacyPolicyPage | ui/src/components/main/Routes.tsx:170 |
| /data-deletion | DataDeletionPage | ui/src/components/main/Routes.tsx:171 |
| /terms | TermsPage | ui/src/components/main/Routes.tsx:172 |
| /terms-and-conditions | Navigate | ui/src/components/main/Routes.tsx:173 |
| /payout-receipt/:receiptId | PayoutReceiptAccessPage | ui/src/components/main/Routes.tsx:174 |
| /performance | PerformancePage | ui/src/components/main/Routes.tsx:175 |
| /error-monitoring | ErrorMonitoringPage | ui/src/components/main/Routes.tsx:176 |
| /reviews | ReviewCounters | ui/src/components/main/Routes.tsx:177 |
| /competitors | Competitors | ui/src/components/main/Routes.tsx:178 |
| /pays | Pays | ui/src/components/main/Routes.tsx:179 |
| /cerebro | Cerebro | ui/src/components/main/Routes.tsx:180 |
| /assistant-manager-tasks | AssistantManagerTasks | ui/src/components/main/Routes.tsx:181 |
| /reports | Reports | ui/src/components/main/Routes.tsx:182 |
| /open-bar | OpenBarControl | ui/src/components/main/Routes.tsx:183 |
| /reports/open-bar | Navigate | ui/src/components/main/Routes.tsx:184 |
| /reports/derived-fields | DerivedFieldsManager | ui/src/components/main/Routes.tsx:185 |
| /reports/dashboards | ReportDashboards | ui/src/components/main/Routes.tsx:186 |
| /account | MyAccount | ui/src/components/main/Routes.tsx:187 |
| /notifications | NotificationsCenter | ui/src/components/main/Routes.tsx:188 |
| /volunteer-progress | VolunteerProgress | ui/src/components/main/Routes.tsx:189 |
| /scheduling | SchedulingLayout | ui/src/components/main/Routes.tsx:190 |
| index | AvailabilityPage | ui/src/components/main/Routes.tsx:191 |
| /scheduling/availability | AvailabilityPage | ui/src/components/main/Routes.tsx:192 |
| /scheduling/builder | BuilderPage | ui/src/components/main/Routes.tsx:193 |
| /scheduling/schedule | ScheduleOverviewPage | ui/src/components/main/Routes.tsx:194 |
| /scheduling/templates | TemplatesPage | ui/src/components/main/Routes.tsx:195 |
| /scheduling/my-shifts | MyShiftsPage | ui/src/components/main/Routes.tsx:196 |
| /scheduling/swaps | SwapsPage | ui/src/components/main/Routes.tsx:197 |
| /scheduling/promotion-routes | PromotionRoutesPage | ui/src/components/main/Routes.tsx:198 |
| /scheduling/history | HistoryPage | ui/src/components/main/Routes.tsx:199 |
| /finance | FinanceLayout | ui/src/components/main/Routes.tsx:201 |
| index | FinanceDashboard | ui/src/components/main/Routes.tsx:202 |
| /finance/transactions | FinanceTransactions | ui/src/components/main/Routes.tsx:203 |
| /finance/refunds | FinanceRefunds | ui/src/components/main/Routes.tsx:204 |
| /finance/accounts | FinanceAccounts | ui/src/components/main/Routes.tsx:205 |
| /finance/vendors | FinanceVendors | ui/src/components/main/Routes.tsx:206 |
| /finance/clients | FinanceClients | ui/src/components/main/Routes.tsx:207 |
| /finance/categories | FinanceCategories | ui/src/components/main/Routes.tsx:208 |
| /finance/recurring | FinanceRecurring | ui/src/components/main/Routes.tsx:209 |
| /finance/budgets | FinanceBudgets | ui/src/components/main/Routes.tsx:210 |
| /finance/volunteer-funds | FinanceVolunteerFunds | ui/src/components/main/Routes.tsx:211 |
| /finance/management-requests | FinanceManagementRequests | ui/src/components/main/Routes.tsx:212 |
| /finance/files | FinanceFiles | ui/src/components/main/Routes.tsx:213 |
| /finance/inventory | FinanceInventory | ui/src/components/main/Routes.tsx:214 |
| /finance/reports | FinanceReports | ui/src/components/main/Routes.tsx:215 |
| /finance/settings | FinanceSettings | ui/src/components/main/Routes.tsx:216 |
| /settings | SettingsLayout | ui/src/components/main/Routes.tsx:219 |
| index | SettingsLanding | ui/src/components/main/Routes.tsx:220 |
| /settings/users | SettingsUsers | ui/src/components/main/Routes.tsx:221 |
| /settings/user-types | SettingsUserTypes | ui/src/components/main/Routes.tsx:222 |
| /settings/permissions | SettingsPermissions | ui/src/components/main/Routes.tsx:223 |
| /settings/pages | Navigate | ui/src/components/main/Routes.tsx:224 |
| /settings/modules | Navigate | ui/src/components/main/Routes.tsx:225 |
| /settings/permissions/pages | Navigate | ui/src/components/main/Routes.tsx:226 |
| /settings/permissions/modules | Navigate | ui/src/components/main/Routes.tsx:227 |
| /settings/products | SettingsProducts | ui/src/components/main/Routes.tsx:228 |
| /settings/product-aliases | SettingsProductAliases | ui/src/components/main/Routes.tsx:229 |
| /settings/product-prices | SettingsProductPrices | ui/src/components/main/Routes.tsx:230 |
| /settings/currencies | SettingsCurrencies | ui/src/components/main/Routes.tsx:231 |
| /settings/product-types | SettingsProductTypes | ui/src/components/main/Routes.tsx:232 |
| /settings/addons | SettingsAddons | ui/src/components/main/Routes.tsx:233 |
| /settings/venues | SettingsVenues | ui/src/components/main/Routes.tsx:234 |
| /settings/product-addons | SettingsProductAddons | ui/src/components/main/Routes.tsx:235 |
| /settings/storefront-promotions | SettingsStorefrontPromotions | ui/src/components/main/Routes.tsx:236 |
| /settings/payment-methods | SettingsPaymentMethods | ui/src/components/main/Routes.tsx:237 |
| /settings/channel-product-prices | SettingsChannelProductPrices | ui/src/components/main/Routes.tsx:238 |
| /settings/channel-commissions | SettingsChannelCommissions | ui/src/components/main/Routes.tsx:239 |
| /settings/actions | SettingsActions | ui/src/components/main/Routes.tsx:240 |
| /settings/sql-helper | SettingsSqlHelper | ui/src/components/main/Routes.tsx:241 |
| /settings/system-management | SettingsSystemManagement | ui/src/components/main/Routes.tsx:242 |
| /settings/db-backups | SettingsDbBackups | ui/src/components/main/Routes.tsx:243 |
| /settings/channels | SettingsChannels | ui/src/components/main/Routes.tsx:244 |
| /settings/staff-profiles | SettingsStaffProfiles | ui/src/components/main/Routes.tsx:245 |
| /settings/shift-roles | SettingsShiftRoles | ui/src/components/main/Routes.tsx:246 |
| /settings/shift-types | SettingsShiftTypes | ui/src/components/main/Routes.tsx:247 |
| /settings/user-shift-roles | SettingsUserShiftRoles | ui/src/components/main/Routes.tsx:248 |
| /settings/review-platforms | SettingsReviewPlatforms | ui/src/components/main/Routes.tsx:249 |
| /settings/compensation-components | SettingsCompensationComponents | ui/src/components/main/Routes.tsx:250 |
| /settings/home-experience | SettingsHomeExperience | ui/src/components/main/Routes.tsx:251 |
| /settings/control-panel | SettingsControlPanel | ui/src/components/main/Routes.tsx:252 |
| /settings/whatsapp | SettingsWhatsApp | ui/src/components/main/Routes.tsx:253 |
| /settings/whatsapp/templates | SettingsWhatsAppTemplates | ui/src/components/main/Routes.tsx:254 |
| /settings/email-previews | SettingsEmailPreviews | ui/src/components/main/Routes.tsx:255 |
| /settings/google-api | SettingsGoogleApi | ui/src/components/main/Routes.tsx:256 |
| /settings/maintenance | SettingsMaintenance | ui/src/components/main/Routes.tsx:257 |

## Runtime inventory

| Surface | Count |
| --- | ---: |
| files | 2243 |
| supportingFiles | 100 |
| routes | 1157 |
| mounts | 173 |
| pages | 106 |
| uiActions | 2448 |
| uiControls | 4397 |
| apiCalls | 953 |
| models | 206 |
| relationships | 198 |
| jobs | 52 |
| permissions | 414 |
| configuration | 365 |
| nonExpressOperations | 53 |
| handlers | 13312 |

## Verification status

There are 163 registered local capability contracts. Registration alone does not establish full module coverage or production readiness. The complete application target remains all eligible operations; pending rows are not counted as delivered.

The inventory parser regression test covers exported router selection, re-export barrels, router factories, middleware path and order, management UI controls and non-Express supporting files. The isolated OAuth and MCP client harness covers PKCE, account/company boundaries, one-use delegation, explicit approval, stale previews, duplicate attempts and uncertain outcomes. Every eligible row remains pending final contract/module/live verification until its adapter and safeguards are verified.
