"""Run as administrator via stdin after Office release. Backs up before editing.

Bridges existing module HTML without rebuilding or shipping unrelated changes.
The canonical @wcb/ui hook deduplicates the widget after future module releases.
"""
from datetime import datetime, timezone
from pathlib import Path
import shutil
import subprocess

backup = Path('/root/backups') / ('office-feedback-' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
backup.mkdir(mode=0o700)
targets = {
    'env': Path('/opt/wcb-office/.env'),
    'office': Path('/etc/nginx/sites-available/office.worldcashbox.ru'),
    'hub': Path('/etc/nginx/sites-available/hub.worldcashbox.ru'),
    'sites': Path('/etc/nginx/sites-available/sites.worldcashbox.ru'),
}
for key, path in targets.items():
    shutil.copy2(path, backup / key)
    (backup / key).chmod(0o600)

env = targets['env'].read_text()
lines = env.splitlines()
for i, line in enumerate(lines):
    if line.startswith('CORS_ORIGINS='):
        values = line.split('=', 1)[1].strip().strip("\"'").split(',')
        values += ['https://hub.worldcashbox.ru', 'https://sites.worldcashbox.ru', 'https://chat.worldcashbox.ru']
        lines[i] = 'CORS_ORIGINS=' + ','.join(dict.fromkeys(v.strip() for v in values if v.strip()))
        break
else:
    raise RuntimeError('CORS_ORIGINS missing: review config before editing')
targets['env'].write_text('\n'.join(lines) + '\n')

for module in ['office', 'hub', 'sites']:
    path = targets[module]
    content = path.read_text()
    if module == 'office':
        if 'client_max_body_size' not in content:
            content = content.replace('server_name office.worldcashbox.ru;', 'server_name office.worldcashbox.ru;\n    client_max_body_size 4m;', 1)
    else:
        marker = '# Shared Office feedback bridge'
        if marker not in content:
            source = 'content' if module == 'hub' else 'sites'
            bridge = f'''    {marker}
    sub_filter_once on;
    sub_filter '</body>' '<script src="https://office.worldcashbox.ru/office-feedback.js" data-module="{source}" data-wcb-feedback="true" defer></script></body>';
'''
            content = content.replace('    server_name ', bridge + '    server_name ', 1)
            if module == 'sites':
                content = content.replace('location / { proxy_pass', 'location / { proxy_set_header Accept-Encoding ""; proxy_pass', 1)
    path.write_text(content)

check = subprocess.run(['nginx', '-t'])
if check.returncode:
    for key in ['office', 'hub', 'sites', 'env']:
        shutil.copy2(backup / key, targets[key])
    raise RuntimeError('Config invalid; backups restored')
subprocess.run(['systemctl', 'reload', 'nginx'], check=True)
subprocess.run(['bash', '-c', 'set -a; . /opt/wcb-office/.env; set +a; exec wcb-pm2 wcb-office restart wcb-office-api --update-env'], check=True, stdout=subprocess.DEVNULL)
print('Backup:', backup)
print('Feedback bridge enabled; API restarted')
