# Server dependency update

Before the VPS production cutover, replace Nodemailer 7 with pinned 10.6.2 and
pin the Prisma CLI's `@prisma/config` transitive dependencies to deepmerge-ts
8.0.2 and Effect 3.22.5 through scoped npm overrides. Prisma client, CLI and PG
adapter remain on 6.19.0; no schema migration or change of database version.

The server lockfile is now committed. Use `npm --prefix server ci --ignore-scripts`
followed by `npm --prefix server run prisma:generate` and `npm --prefix server run build`.
Do not use `npm audit fix --force` to apply the suggested Prisma major upgrade.
Reassess the scoped overrides when upgrading Prisma/config or introducing a custom
Prisma configuration; overriding a transitive major version is not an upstream
compatibility guarantee.

Validation: full server npm audit reports zero known advisories in this resolved
lockfile, Prisma generation succeeds, TypeScript compiles, local SMTP/Resend
fixtures cover login, registration and reminder mail, provider rejection and
HTML escaping, and personal-storage integration passes with a temporary PG16.15
and simulated S3 endpoint. No real email is sent by the fixture.

This is a server dependency audit result at the time of this change, not a full
application security audit. The frontend dependencies were not updated here.
First deploy and test email login in homologation; production remains stopped
until the migration cutover is ready.
