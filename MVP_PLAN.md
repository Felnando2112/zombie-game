# Freelancer Client Portal: MVP Plan

**Status:** Draft for review. No implementation is approved yet.

## Goal

Build a Laravel web application where a freelancer can organize client projects,
share their status with clients, and pay for a subscription when they need more
projects.

## Proposed scope

### 1. Accounts and organizations

- Users can register, sign in, reset their password, and sign out.
- A freelancer can create an organization and becomes its owner.
- The owner can invite clients by email; clients accept the invitation by signing
  in or creating an account.
- A user may belong to more than one organization and can switch between them.

### 2. Clients and projects

- The owner can create, edit, and archive projects.
- Each project has a name, description, status, and one assigned client.
- Clients can view only projects assigned to them, including their status.
- Suggested statuses: planned, in progress, and completed.

### 3. Permissions and isolation

- **Owner:** manages their organization, clients, projects, and subscription.
- **Client:** views their assigned projects; cannot manage projects or billing.
- Access is checked on every request. Users cannot access another organization's
  data by changing an address or identifier.

### 4. Plans and billing

- **Free:** one active project per organization.
- **Paid:** more active projects; exact limit and price to be decided.
- An owner can subscribe, view billing status, and manage or cancel their
  subscription through Stripe's hosted billing pages.
- Stripe webhooks update the application's subscription status.
- Archived projects do not count toward the active-project limit.
- If an organization exceeds its current limit after a downgrade or
  cancellation, existing projects remain accessible, but creating or
  unarchiving projects is blocked until it is within the limit.

## Out of scope

- File sharing, invoices, online client payments, and messaging.
- Additional staff roles, custom project workflows, and advanced reporting.
- Annual billing, discounts, trials, and multiple paid tiers.
- Mobile apps and third-party integrations beyond Stripe and email.

## Implementation approach

- Laravel with a simple server-rendered interface and an authentication starter
  kit.
- A relational database with users, organizations, memberships, invitations,
  projects, and subscription records.
- Laravel policies and organization-scoped queries for authorization and tenant
  isolation.
- Laravel Cashier with Stripe Checkout, the customer billing portal, and webhook
  handling for subscriptions.
- Email invitations; queue delivery when the deployment environment supports it.

## Phases

1. **Foundation:** set up Laravel, authentication, and the database.
2. **Organization and clients:** create organizations, invitations, membership,
   and access rules.
3. **Projects:** add project management, client views, and active-project limits.
4. **Billing:** integrate the paid plan, billing portal, and Stripe webhooks.
5. **Verification and launch preparation:** check the flows below, configure
   deployment secrets and webhook endpoints, and document local setup.

## Acceptance criteria

- An owner can register, create an organization, invite a client, and assign
  that client a project.
- An invited client can accept the invitation and see their assigned project
  but cannot edit it or view unassigned projects.
- Members cannot access projects or billing data from another organization.
- A free organization cannot create or unarchive a second active project.
- A paid subscription permits the agreed number of active projects, and
  cancellation or downgrade applies the limit behavior described above.
- Subscription changes received through Stripe webhooks are reflected in the
  application; repeated webhook delivery does not cause duplicate effects.
- Owners can manage their subscription; clients cannot access billing.
- Core authentication, invitation, project, authorization, limit, and billing
  flows are verified, including Stripe test-mode webhook events.

## Decisions for approval

- Paid plan price and active-project limit.
- Whether a freelancer needs multiple organizations in the first release.
- Whether a project should have exactly one client or support several.
- Preferred interface style and deployment provider.
