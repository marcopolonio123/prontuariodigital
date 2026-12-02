# Operational email alerts

Prepared for installation on the existing Ubuntu VPS. These files do not mean
alerts have already been deployed or that any email has been delivered.
Run `ops/install-ops-alerts.sh <pinned-commit>` as root after reviewing it.
It downloads the pinned Node script, checks SHA-256 and tests SMTP before
changing operational units. A test accepted by SMTP still needs confirmation
in the destination mailbox: `noreply@meetsolutions.com.br`.

SMTP settings come from `/etc/mydoctor/mydoctor.env`: `SMTP_HOST`, `SMTP_PORT`,
`SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`. Default host is smtp.hostinger.com.
Only ports 465 (TLS) and 587 (mandatory STARTTLS) are accepted. Resend is not
used for alerts. Existing application mail configuration is not changed.
To use only Hostinger for application email too, separately validate its SMTP
path before removing RESEND_API_KEY from application environment files.
Recipients live in root-only `/etc/mydoctor/alerts.env`, key ALERT_TO.

## Units and files

- `mydoctor-monitor.timer`: after boot and every five minutes.
- `mydoctor-monitor.service`: health, database, R2, disk, certificates, backup
  scheduling and freshness checks.
- `mydoctor-alert@.service`: OnFailure email for application units, Nginx,
  backup coordinator and Certbot. PostgreSQL is checked by polling.
- `mydoctor-backup-notify.service`: records the last complete backup and sends
  at most one success report per Sao Paulo calendar date.
- `mydoctor-alert-test.service`: explicit manual SMTP test, not enabled.
- `/usr/local/sbin/mydoctor-ops.mjs`: implementation using installed pg and
  nodemailer from the production application, without new npm dependencies.
- `/var/lib/mydoctor-monitor/backup-success.json`: completion receipt.
- `/var/lib/mydoctor-monitor/state.json`: issue and email deduplication state.
- `/etc/systemd/system/<unit>.d/20-mydoctor-alerts.conf`: OnFailure drop-ins.

No web application restart, PostgreSQL mutation or firewall change is needed.
The backup coordinator appends the notification after all existing steps.
Shared flock locks serialize backup and monitor state independently. The monitor
does not acquire the backup lock. It does not send journals or patient details.
Email failure is visible in systemd logs and remains retryable on later checks.
Failure reports repeat at most every six hours per issue; a successful check
sends recovery once. Daily success emails concern the completed backup, not
a guarantee that every application feature works.

## Checks and limits

Services: mydoctor, mydoctor-teste, nginx, postgresql@16-main. Internal health
HTTP on 8788 and 8787 is paired with real SELECT queries against both local
databases, checking database and role identities. R2 probes read-only listing
of both source buckets and the backup bucket. Other checks: more than 15% free
filesystem capacity, TLS certificates valid for over 21 days, an enabled and
active backup timer, last backup service Result=success, a complete-backup
receipt younger than 26 hours, and last Certbot service Result=success.

Run `journalctl -u mydoctor-monitor.service -u mydoctor-alert-test.service
--no-pager -n 50` for diagnostics. Credentials and raw provider failures are
intentionally excluded from outgoing mail and application logs of this monitor.
SMS/WhatsApp require a separately authorized messaging integration.

This monitor runs on the VPS: a total VPS/network outage cannot notify through
it until service returns. External outage monitoring is not configured here.
The monitor's email credentials and code share the same server failure domain.

Tests: `node --test ops/mydoctor-ops.test.mjs` covers TLS configuration, header
validation, secret-safe parsing, failure/recovery deduplication, partial unit
events, email retry semantics and success reporting by the Sao Paulo date.
Transport and VPS health probes still require the installation test.
