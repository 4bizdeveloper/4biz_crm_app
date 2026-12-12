# 4Biz CRM

CRM web app built with Next.js App Router, TypeScript, and Prisma ORM. The current Prisma schema targets the existing Supabase PostgreSQL database.

## Database configuration

Set `DATABASE_URL` to the PostgreSQL connection used by the running app. Set `DIRECT_URL` to a direct or session-pooler PostgreSQL connection for Prisma CLI operations such as schema introspection. Copy `.env.example` and fill in the values for your environment. Do not expose database URLs through `NEXT_PUBLIC_` variables.

The schema in `prisma/schema.prisma` is introspected from the current database and includes all 28 public application tables. Run `npm run db:pull` to refresh it from the configured database, then `npm run db:generate` to regenerate Prisma Client. The production build generates Prisma Client before running Next.js.

The database provider is a schema-time choice in Prisma, not a runtime environment toggle: a schema has one provider, and this CRM schema currently uses PostgreSQL-specific native types and enums. Switching to MySQL or SQLite requires a provider-compatible schema, the matching Prisma driver adapter, regenerating the client, and migrating/copying the data. Prisma ORM 7.10 does not currently support MongoDB; do not switch this project to MongoDB by changing only the connection URL.

Prisma is the only application database client. The app continues to use Supabase as its PostgreSQL host; it no longer uses Supabase's REST/Data API or client keys for database access.

## Getting started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) to use the app.
