#!/bin/bash
set -euo pipefail
umask 077

[[ $(id -u) = 0 ]] || { echo 'Execute como root no VPS.' >&2; exit 1; }
versao=${1:-}
[[ $versao =~ ^[0-9a-f]{40}$ ]] || { echo 'Informe o commit de instalação.' >&2; exit 1; }
for arquivo in /etc/mydoctor/mydoctor.env /etc/mydoctor/mydoctor-teste.env /usr/local/sbin/mydoctor-backup-completo; do
  [[ -f $arquivo ]] || { echo 'Pré-requisito ausente.' >&2; exit 1; }
done
[[ -f /opt/mydoctor/app/server/node_modules/nodemailer/package.json ]] || exit 1
temporario=$(mktemp -d)
trap 'rm -rf "$temporario"' EXIT
curl -fsSL "https://raw.githubusercontent.com/marcopolonio123/prontuariodigital/$versao/ops/mydoctor-ops.mjs" -o "$temporario/mydoctor-ops.mjs"
echo "4f255b9142fa85afc860b9b610c0375b751121fb07af3ae57d73d2bc78569563  $temporario/mydoctor-ops.mjs" | sha256sum --check
/usr/bin/node --check "$temporario/mydoctor-ops.mjs"
install -o root -g root -m 750 "$temporario/mydoctor-ops.mjs" /usr/local/sbin/mydoctor-ops.mjs
install -d -o root -g root -m 700 /var/lib/mydoctor-monitor
if [[ ! -e /etc/mydoctor/alerts.env ]]; then
  printf '%s\n' 'ALERT_TO=noreply@meetsolutions.com.br' > /etc/mydoctor/alerts.env
  chmod 600 /etc/mydoctor/alerts.env
fi

# First test SMTP. Failure stops before changing operational units or timers.
cat > /etc/systemd/system/mydoctor-alert-test.service <<'UNIT'
[Unit]
Description=Teste SMTP dos alertas MyDoctor
After=network-online.target
[Service]
Type=oneshot
User=root
EnvironmentFile=/etc/mydoctor/mydoctor.env
EnvironmentFile=/etc/mydoctor/alerts.env
ExecStart=/usr/bin/flock -w 25 /run/mydoctor-monitor.lock /usr/bin/node /usr/local/sbin/mydoctor-ops.mjs test
UMask=0077
PrivateTmp=true
TimeoutStartSec=90
UNIT
systemctl daemon-reload
systemctl start mydoctor-alert-test.service
echo 'SMTP aceitou o teste. Confira a entrega em noreply@meetsolutions.com.br.'

cat > /etc/systemd/system/mydoctor-alert@.service <<'UNIT'
[Unit]
Description=Alerta de falha MyDoctor para %i
After=network-online.target
[Service]
Type=oneshot
User=root
EnvironmentFile=/etc/mydoctor/mydoctor.env
EnvironmentFile=/etc/mydoctor/alerts.env
ExecStart=/usr/bin/flock -w 25 /run/mydoctor-monitor.lock /usr/bin/node /usr/local/sbin/mydoctor-ops.mjs notify %i
UMask=0077
PrivateTmp=true
TimeoutStartSec=90
UNIT

cat > /etc/systemd/system/mydoctor-monitor.service <<'UNIT'
[Unit]
Description=Verificacao operacional MyDoctor
After=network-online.target postgresql.service
Wants=network-online.target
[Service]
Type=oneshot
User=root
EnvironmentFile=/etc/mydoctor/mydoctor.env
EnvironmentFile=/etc/mydoctor/alerts.env
ExecStart=/usr/bin/flock -w 25 /run/mydoctor-monitor.lock /usr/bin/node /usr/local/sbin/mydoctor-ops.mjs check
UMask=0077
PrivateTmp=true
TimeoutStartSec=180
UNIT

cat > /etc/systemd/system/mydoctor-monitor.timer <<'UNIT'
[Unit]
Description=Monitor MyDoctor a cada cinco minutos
[Timer]
OnBootSec=2min
OnUnitActiveSec=5min
AccuracySec=30s
Unit=mydoctor-monitor.service
[Install]
WantedBy=timers.target
UNIT

cat > /etc/systemd/system/mydoctor-backup-notify.service <<'UNIT'
[Unit]
Description=Registrar e informar conclusao do backup MyDoctor
After=network-online.target
[Service]
Type=oneshot
User=root
EnvironmentFile=/etc/mydoctor/mydoctor.env
EnvironmentFile=/etc/mydoctor/alerts.env
ExecStart=/usr/bin/flock -w 25 /run/mydoctor-monitor.lock /usr/bin/node /usr/local/sbin/mydoctor-ops.mjs backup-ok
UMask=0077
PrivateTmp=true
TimeoutStartSec=90
UNIT

for unidade in mydoctor.service mydoctor-teste.service nginx.service mydoctor-backup.service certbot.service; do
  install -d -m 755 "/etc/systemd/system/$unidade.d"
  printf '[Unit]\nOnFailure=mydoctor-alert@%%n.service\n' > "/etc/systemd/system/$unidade.d/20-mydoctor-alerts.conf"
done

# Append a notification only after the complete existing backup script succeeds.
python3 - <<'PY'
from pathlib import Path
from datetime import datetime, timezone
import shutil, subprocess
p=Path('/usr/local/sbin/mydoctor-backup-completo')
s=p.read_text()
required=['set -eu','/run/mydoctor-backup.lock','mydoctor-backup-offsite',
          'mydoctor-backup-documentos.mjs','mydoctor-backup-retencao --apply',
          'mydoctor-backup-documentos-retencao.mjs --apply',
          'mydoctor-backup-cofre-mensal.mjs --retention-apply']
if not all(token in s for token in required):
    raise SystemExit('Coordenador diferente do esperado. Nenhuma alteração no coordenador.')
command='/usr/bin/systemctl start mydoctor-backup-notify.service'
if command not in s:
    stamp=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    shutil.copy2(p, str(p)+'.before-alerts-'+stamp)
    temporary=p.with_name(p.name+'.alerts-partial')
    temporary.write_text(s.rstrip()+'\n'+command+'\n')
    temporary.chmod(0o750)
    subprocess.run(['/bin/sh','-n',str(temporary)],check=True)
    temporary.replace(p)
PY

systemctl daemon-reload
systemctl start mydoctor-backup.service
systemctl enable --now mydoctor-monitor.timer
systemctl start mydoctor-monitor.service
systemctl show mydoctor-backup.service mydoctor-monitor.service -p Id -p Result -p ExecMainStatus
systemctl list-timers mydoctor-backup.timer mydoctor-monitor.timer --no-pager
echo 'Instalação concluída. Confirme a chegada do teste e do relatório do backup.'
