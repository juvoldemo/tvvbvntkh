import json, re, subprocess
from pathlib import Path

manifest = Path('/home/adminvu/report-snapshots-production/manifest.json')
active = Path('/home/adminvu/income-reports/active')
revision = json.loads(manifest.read_text())['generation']
if not re.fullmatch(r'generation-[a-f0-9-]{36}', revision):
    raise ValueError('Invalid report revision')
if active.exists() and active.read_text() == revision:
    raise SystemExit(0)
image = '5kwzz69fxf8meum63gqt9prw'
containers = subprocess.check_output(['docker','ps','--filter','name=^/'+image+'-','--format','{{.Names}}'],text=True).splitlines()
for container in containers:
    mounts = json.loads(subprocess.check_output(['docker','inspect','--format','{{json .Mounts}}',container]))
    if not any(m['Source'] == str(active.parent) and m['Destination']=='/var/lib/income-reports' for m in mounts):
        continue
    source = Path(__file__).with_name('income-snapshot.cjs').read_text()
    source += '\nrefresh(process.argv[2]).catch(e=>{console.error(e.message);process.exitCode=1})'
    subprocess.run(['docker','exec','-i',container,'node','-',revision],input=source,text=True,check=True)
    break
else:
    raise RuntimeError('Income volume unavailable')
