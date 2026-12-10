#!/usr/bin/python3
import json
import subprocess
import sys
from html import escape

for line in sys.stdin:
    try:
        record = json.loads(line)
        effort = record['effort'].capitalize()
        model = escape(record['model'])
        chat = escape(record['threadId'][-8:])
    except (ValueError, KeyError, AttributeError, TypeError):
        continue
    subprocess.run(['/usr/bin/notify-send', '--app-name=Codex Adaptive Effort',
                    '--icon=chatgpt', '--expire-time=5000', f'Codex effort · {effort}',
                    f'{model} · Chat {chat}'], check=True)
