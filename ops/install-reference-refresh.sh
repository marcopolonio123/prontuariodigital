#!/bin/bash
# Installs units only. Start, verify and enable the timer separately.
set -euo pipefail
[[ $(id -u) == 0 ]] || { echo 'Execute no VPS como root.' >&2; exit 1; }
environment=${1:-}
case "$environment" in
  homologacao) account=mydoctor-teste; app=/opt/mydoctor-teste/app; envfile=/etc/mydoctor/mydoctor-teste.env; webunit=mydoctor-teste; clock=04:00:00 ;;
  producao) account=mydoctor; app=/opt/mydoctor/app; envfile=/etc/mydoctor/mydoctor.env; webunit=mydoctor; clock=04:30:00 ;;
  *) echo 'Uso: bash ops/install-reference-refresh.sh homologacao|producao' >&2; exit 1 ;;
esac
python3 -c 'import openpyxl'
command -v pdftotext >/dev/null
[[ -f "$envfile" && -f "$app/server/dist/reference-refresh.js" && -f "$app/server/dist/reference-data.js" ]] || { echo 'Compile e configure este ambiente antes de instalar.' >&2; exit 1; }
storage=/var/lib/mydoctor-references-$environment
unit=mydoctor-references-$environment
install -d -o "$account" -g "$account" -m 750 "$storage"
install -d -m 755 "/etc/systemd/system/$webunit.service.d"
cat > "/etc/systemd/system/$webunit.service.d/reference-data.conf" <<EOF
[Service]
Environment=MYDOCTOR_REFERENCE_DIR=$storage/current
EOF
cat > "/etc/systemd/system/$unit.service" <<EOF
[Unit]
Description=MyDoctor $environment - medicamentos oficiais e referencias CNES
After=network-online.target postgresql.service
Wants=network-online.target
OnFailure=$unit-alert.service

[Service]
Type=oneshot
User=$account
Group=$account
WorkingDirectory=$app
EnvironmentFile=$envfile
Environment=REFERENCE_STORAGE_DIR=$storage
Environment=MYDOCTOR_REFERENCE_DIR=$storage/current
ExecStart=/usr/bin/node $app/server/scripts/reference-refresh.mjs
TimeoutStartSec=3600
UMask=0027
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$storage
EOF
cat > "/etc/systemd/system/$unit.timer" <<EOF
[Unit]
Description=Atualizacao diaria dos cadastros MyDoctor $environment

[Timer]
OnCalendar=*-*-* $clock America/Sao_Paulo
Persistent=true
Unit=$unit.service

[Install]
WantedBy=timers.target
EOF
for kind in alert test-alert; do
  argument=''
  [[ "$kind" != test-alert ]] || argument='--test'
  cat > "/etc/systemd/system/$unit-$kind.service" <<EOF
[Unit]
Description=Aviso operacional de cadastros MyDoctor $environment ($kind)
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
User=$account
Group=$account
WorkingDirectory=$app
EnvironmentFile=$envfile
Environment=REFERENCE_ENVIRONMENT=$environment
Environment=REFERENCE_ALERT_TO=noreply@meetsolutions.com.br
ExecStart=/usr/bin/node $app/server/scripts/reference-alert.mjs $argument
TimeoutStartSec=120
UMask=0027
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
EOF
done
systemctl daemon-reload
systemd-analyze verify "/etc/systemd/system/$unit.service" "/etc/systemd/system/$unit.timer" "/etc/systemd/system/$unit-alert.service" "/etc/systemd/system/$unit-test-alert.service"
echo "Unidades instaladas. Timer ainda nao ativado. Execute e confira $unit.service e $unit-test-alert.service antes de ativar $unit.timer."
echo "Reinicie $webunit somente apos a primeira atualizacao validada para carregar MYDOCTOR_REFERENCE_DIR."
