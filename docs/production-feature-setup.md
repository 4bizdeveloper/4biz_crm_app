# Production configuration for the new CRM modules

## Server-only environment variables

Keep these values in the production server environment or GitHub/VPS secret manager. Never commit credentials to this repository.

### Supabase and customer sessions
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` (or `SUPABASE_SECRET_KEY`)
- `CRM_SESSION_SECRET` — a long, random secret used to sign customer portal sessions.

The customer portal and new CRM APIs use the server-side Supabase key. Do not expose it to browser code.

### Email delivery (Resend)
- `RESEND_API_KEY`
- `RESEND_FROM_EMAIL` — a sender address verified in Resend.

### WhatsApp delivery (Meta WhatsApp Cloud API)
- `META_WHATSAPP_TOKEN`
- `META_WHATSAPP_PHONE_NUMBER_ID`
- `META_WHATSAPP_TEMPLATE_LANGUAGE` (optional; defaults to `en`)

WhatsApp templates must already be approved in Meta Business Manager. For automation, create a CRM template whose name exactly matches the approved Meta template name and select the **Automatic on qualification** trigger. The current adapter sends three body parameters in this order: customer name, company, email. Ensure the approved Meta template has matching placeholders.

## CRM workflow

- Customer portal accounts are created by HR department leads or Super Admin.
- Temporary customer passwords must be at least 10 characters and customers must change them before they can message the team.
- Project progress is stored as an integer from 0 to 100.
- Marketing messages are sent only to leads with recorded marketing consent and a qualified/high-conversion state.
- Repeated sends for the same campaign, lead, channel and template are blocked by a unique deduplication key.
- A quotation must be approved before the invoice-conversion endpoint will create an invoice.
- Invoice email delivery is restricted to invoices created from converted, approved quotations.

## Ads Manager integrations

The CRM stores campaign platform and external account/campaign identifiers. Live Google Ads or Meta Ads account authorization and reporting sync still require the chosen platform(s), account IDs, and provider OAuth/API credentials. Do not store provider access tokens in source control.

## Production deployment troubleshooting

The GitHub Actions VPS deployment uses these repository secrets:
- `SSH_HOST`
- `SSH_USERNAME`
- `SSH_KEY`

If the SSH action fails before the first remote-script message ("Entering production application directory"), verify the host, port 22 reachability, username, private key, authorized key on the VPS, and firewall rules. The workflow serializes deployments so multiple pushes do not run remote builds concurrently.
