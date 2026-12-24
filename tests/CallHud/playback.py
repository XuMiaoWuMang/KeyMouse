"""Verify live HUD output from a hidden CLI; opt in to a real Windows UAC prompt with --uac."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile


def transcript(cli, flow, report, elevated):
    command = [str(cli), *(['--editor-admin-run'] if elevated else []), 'run', str(flow), '--report', str(report)]
    events = []
    with subprocess.Popen(command, creationflags=subprocess.CREATE_NO_WINDOW,
                          env={**os.environ, 'KEYMOUSE_HUD': '1', 'KEYMOUSE_OUTPUT_ENCODING': 'utf-8'},
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          encoding='utf-8', errors='strict') as proc:
        for line in proc.stdout:
            print(line, end='')
            if line.startswith('@keymouse-hud/v1 '):
                event = json.loads(line.split(' ', 1)[1])
                if not events and proc.poll() is not None:
                    raise AssertionError('First step was buffered until process exit')
                events.append(event)
        if proc.wait() != 0:
            raise RuntimeError(f'Playback exited with code {proc.returncode}')
    if [event['status'] for event in events] != ['current', 'done']:
        raise AssertionError(f'Missing sleep step events: {events!r}')
    return events


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cli', type=Path)
    parser.add_argument('--uac', action='store_true')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='keymouse-hud-') as tmp:
        flow = Path(tmp) / '浮窗.json'
        flow.write_text(json.dumps({'format': 'keymouse-flow', 'version': 1,
                                    'steps': [{'type': 'sleep', 'ms': 1500, 'delayMs': 0}]}), encoding='utf-8')
        normal = transcript(args.cli.resolve(), flow, Path(tmp) / 'normal.json', False)
        if args.uac:
            admin = transcript(args.cli.resolve(), flow, Path(tmp) / 'admin.json', True)
            if admin != normal:
                raise AssertionError('Admin and normal HUD events differ')
        print('PASS: ' + ('identical normal and elevated HUD events' if args.uac else 'normal live HUD events'))
