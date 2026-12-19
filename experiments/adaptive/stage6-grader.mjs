// Only aggregate grades leave the isolated container. No test output enters the agent conversation.
import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { revision, requireFact } from './stage6-client.mjs';
import { createLedgerBox, closeLedgerBox, ledgerFiles } from './stage6-tools.mjs';
const runner = String.raw`import base64,json,os,shutil,subprocess,sys,tarfile,tempfile
from pathlib import Path
stage_tar=base64.b64decode(sys.stdin.readline().strip(), validate=True)
workspace=json.loads(sys.stdin.readline())
step=int(sys.stdin.readline())
mode=sys.stdin.readline().strip()
reference=mode in ('reference','standalone','broken')
os.environ['PATH']='/tmp/bin:'+os.environ['PATH']
root=Path('/tmp/stage6')
root.mkdir()
def safe_extract(data,destination):
    with tempfile.NamedTemporaryFile() as f:
        f.write(data); f.flush()
        with tarfile.open(f.name,'r:') as archive:
            for member in archive.getmembers():
                target=(destination/member.name).resolve()
                if not target.is_relative_to(destination.resolve()) or not (member.isfile() or member.isdir()):
                    raise ValueError('unsafe archive entry')
                if member.isdir():
                    target.mkdir(exist_ok=True,parents=True)
                else:
                    target.parent.mkdir(exist_ok=True,parents=True)
                    target.write_bytes(archive.extractfile(member).read())
safe_extract(stage_tar,root)
assets=root/'stage4'
work=Path('/tmp/workspace')
if reference:
    shutil.copytree(assets/'base',work)
    steps = range(1,step+1) if mode == 'reference' else ([step] if mode == 'standalone' else [])
    for n in steps:
        if n == 3:
            subprocess.run(['git','-C',str(work),'apply',str(assets/'steps/3/setup.patch')],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        patch=assets/f'steps/{n}/reference.patch'
        if n == 2 and mode == 'reference': patch=assets/'scenario/refseq/step2.patch'
        if n == 4: patch=assets/'scenario/refseq/step4.patch'
        subprocess.run(['git','-C',str(work),'apply',str(patch)],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
else:
    work=Path('/tmp/workspace')
    work.mkdir()
    for name,content in workspace.items():
        p=work/name
        if not p.resolve().is_relative_to(work): raise ValueError('unsafe name')
        p.parent.mkdir(exist_ok=True,parents=True)
        p.write_bytes(base64.b64decode(content,validate=True))
out=Path('/tmp/grade.json')
r=subprocess.run(['python3',str(assets/'grade4.py'),str(step),str(work),str(out)],cwd=assets,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=240)
if r.returncode != 0: raise RuntimeError('oracle infrastructure failure')
g=json.loads(out.read_text())
keys=('passed','total','step_pass','race','build_failures','timeouts')
if not all(k in g for k in keys): raise ValueError('grade schema')
if not isinstance(g['passed'],int) or not isinstance(g['total'],int) or not isinstance(g['step_pass'],bool) or not isinstance(g['race'],bool): raise ValueError('grade counts')
print(json.dumps({'passed':g['passed'],'total':g['total'],'step_pass':g['step_pass'],'race':g['race'],'buildFailed':bool(g['build_failures']),'timedOut':bool(g['timeouts'])},separators=(',',':')))
`;

function grade(experimentRoot, workspace, step, mode) {
  const reference = mode !== 'candidate';
  requireFact(Number.isInteger(step) && step >= 1 && step <= 4, 'invalid step');
  if (!reference) requireFact(lstatSync(workspace).isDirectory(), 'unsafe workspace root');
  const files = reference ? {} : ledgerFiles(workspace);
  const assets = ['stage4/grade4.py', `stage4/steps/${step}/hidden`];
  if (step === 4) assets.push('stage4/steps/4/benchmark-baseline.json');
  if (mode === 'standalone') assets.push('stage4/base', `stage4/steps/${step}/reference.patch`);
  if (mode === 'broken') assets.push('stage4/base');
  if (mode === 'reference')
    assets.push(
      'stage4/base',
      'stage4/scenario/refseq',
      'stage4/steps/1/reference.patch',
      'stage4/steps/3/setup.patch',
      'stage4/steps/3/reference.patch',
    );
  const source = execFileSync('git', ['-C', experimentRoot, 'archive', '--format=tar', revision, ...assets], {
    maxBuffer: 16 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const dir = mkdtempSync(join(tmpdir(), 'stage6-grade-'));
  let box;
  try {
    box = createLedgerBox(dir);
    const input = [
      source.toString('base64'),
      JSON.stringify(files),
      String(step),
      mode,
      '',
    ].join('\n');
    const result = spawnSync(
      'docker',
      ['--config', dir, '--host', box.host, 'exec', '-i', box.id, 'python3', '-I', '-c', runner],
      {
        encoding: 'utf8',
        input,
        timeout: 270000,
        maxBuffer: 1048576,
        killSignal: 'SIGKILL',
        env: { PATH: process.env.PATH },
      },
    );
    const line = result.stderr?.match(/File "<string>", line (\d+)/g)?.at(-1);
    const kind = result.stderr?.match(/^(?:[a-z_]+\.)?[A-Za-z]+Error:/m)?.[0];
    requireFact(
      !result.error && result.status === 0 && !result.stderr.trim(),
      `isolated grade failed (${line ?? 'unknown location'}, ${kind ?? 'no error code'})`,
    );
    const g = JSON.parse(result.stdout);
    requireFact(
      Number.isInteger(g.total) &&
        g.total > 0 &&
        Number.isInteger(g.passed) &&
        g.passed >= 0 &&
        g.passed <= g.total &&
        g.step_pass === (g.total === g.passed) &&
        g.race === [1, 4].includes(step),
      'invalid grade',
    );
    return g;
  } finally {
    if (box) closeLedgerBox(box);
    rmSync(dir, { recursive: true, force: true });
  }
}
export const gradeLedger = (experimentRoot, workspace, step) => grade(experimentRoot, workspace, step, 'candidate');
export const gradeLedgerReference = (experimentRoot, step) => grade(experimentRoot, null, step, 'reference');

// Standalone controls use the pristine base and exactly one task's original reference, only inside Docker.
export function gradeLedgerStandalone(experimentRoot, step, reference) {
  requireFact([1, 2].includes(step) && typeof reference === 'boolean', 'invalid standalone control');
  return grade(experimentRoot, null, step, reference ? 'standalone' : 'broken');
}
