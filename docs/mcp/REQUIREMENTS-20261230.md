Omni-Lodge — Full Application Integration Requirement

This requirement supersedes any previous limitation to specific pages, modules or read-only operations.

1. Complete application coverage

Integrate the entire Omni-Lodge application with ChatGPT through an authenticated, bidirectional MCP connection.

The objective is to allow Pablo to operate Omni-Lodge through natural-language instructions, including voice conversations, without manually navigating the application.

Every authorized operation available through the Omni-Lodge interface should have an equivalent AI-accessible capability wherever technically supported.

Do not limit implementation to bookings, staff, finances, marketing or customer communications.

2. Mandatory repository audit

Before implementation, inspect the entire application, including:

- All frontend pages and routes.
- Navigation menus and submenus.
- Hidden and administrator-only pages.
- Dashboards, reports and analytics.
- Forms, tables, filters and search functionality.
- Buttons, menus and available actions.
- Backend API endpoints.
- Controllers, services and business logic.
- Database models and relationships.
- Authentication and authorization.
- Third-party integrations.
- Scheduled jobs and automations.
- Application settings and configurations.
- Import and export functionality.
- Existing notification systems.

Do not rely exclusively on the modules mentioned in the previous handoff.

3. Full operational capabilities

For every applicable module, support the existing authorized operations:

- Read, search and filter.
- Create and duplicate.
- Update and edit.
- Delete, archive and restore.
- Approve and reject.
- Assign and reassign.
- Cancel and reschedule.
- Import and export.
- Generate reports.
- Execute existing workflows.
- Manage settings.
- Perform authorized bulk operations.

Reuse existing application services and validation rules. Do not bypass business logic or expose unrestricted database access.

4. Application coverage matrix

Create and maintain a comprehensive coverage matrix with the following fields:

Field| Description
Module| Application module
Page| Frontend page or route
Action| Available operation
Backend| Existing endpoint or service
Permission| Required user permission
MCP tool| Corresponding AI capability
Risk| Operation risk classification
Status| Implementation status
Tests| Verification results

Every discovered page and operation must be accounted for.

Any unsupported functionality must be explicitly documented, with the reason, technical dependency and proposed resolution.

The target is 100% coverage of eligible application functionality.

5. Centralized integration architecture

Build a modular MCP architecture with a centralized capability registry.

Each capability should define its name, description, input schema, output schema, permissions, risk classification, validation rules and underlying business service.

Support capability discovery so ChatGPT can identify the appropriate operations without needing every tool loaded simultaneously, where supported by the client.

Avoid building a separate integration for every frontend page when multiple pages use the same underlying business operation.

6. Security and action management

ChatGPT must inherit the authenticated user's existing Omni-Lodge permissions.

Full application coverage does not mean unrestricted administrator access.

Implement:

- Secure, persistent authentication.
- Role-based and company-level access controls.
- Explicit confirmation for destructive or high-impact actions.
- Previews for bulk changes and customer communications.
- Idempotency protection.
- Transactional consistency.
- Audit logs with before-and-after values where appropriate.
- Protection against accidental duplicate operations.
- Recovery and rollback mechanisms where supported.
- Credential revocation and emergency access suspension.

Preserve the existing restricted production read connector.

Never expose arbitrary SQL, shell execution, passwords, payment credentials or production secrets.

7. Future-proof integration

The MCP integration must evolve alongside Omni-Lodge.

Whenever a new page, module or business operation is introduced:

1. Identify its AI-accessible capabilities.
2. Register the appropriate tools.
3. Apply existing permissions and validation.
4. Update the coverage matrix.
5. Add automated tests.
6. Verify compatibility with ChatGPT.

Introduce CI/CD checks to detect undocumented or unclassified business operations where practical.

8. Immediate NYE priorities

Although the overall scope covers the entire application, prioritize the following operational requirements for December 31, 2026:

- Live booking and guest counts.
- Accurate breakdown of the 17:00 and 19:30 groups.
- Booking creation and modification.
- Wristband and route assignments.
- Keeping entire bookings together.
- Enforcing Coco's maximum capacity of 150 guests.
- Allocating remaining guests to Aura.
- Staff and guide assignments.
- Personalized reminder emails containing meeting details and existing booking QR codes.
- Preserving the existing WhatsApp automation.

These priorities must not become permanent limitations on the integration.

9. Acceptance criteria

The project is complete when:

- Every Omni-Lodge page and operation has been audited.
- All eligible business operations are accessible through MCP.
- Read and write functionality has been tested.
- Existing permissions are enforced.
- High-risk operations have appropriate safeguards.
- Unsupported capabilities are explicitly documented.
- ChatGPT can authenticate and execute authorized operations against live Omni-Lodge data.
- Future functionality can be integrated through a standardized development process.
- Deployment, monitoring and recovery procedures are documented.

Deliver the complete coverage matrix, implementation, automated tests, deployment instructions and verified connection details.

Implementation status: This is the requested specification. The full application audit, implementation, deployment and authenticated ChatGPT connection have not yet been completed or verified.