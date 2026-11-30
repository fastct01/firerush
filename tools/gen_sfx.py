#!/usr/bin/env python3
"""Generate Firerush's recorded sound effects with the ElevenLabs sound-effects API.

    ELEVENLABS_API_KEY=sk_... python3 tools/gen_sfx.py            # every sound
    ELEVENLABS_API_KEY=sk_... python3 tools/gen_sfx.py taskdone   # just some

The key needs the "Sound Effects" permission (ElevenLabs > Developers > API keys).
Each sound is generated `takes` times: the raw downloads go to tools/sfx-source/<name><n>.mp3,
trimmed and peak-normalised copies to public/sfx/<name><n>.mp3, which src/engine/audio.ts loads.
"""
import json
import os
import pathlib
import re
import subprocess
import sys
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW = ROOT / 'tools' / 'sfx-source'
OUT = ROOT / 'public' / 'sfx'
API = 'https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128'
TAIL = ', no music, no voice'

# name: (seconds, takes, prompt)
SOUNDS = {
    # A step of the story ticked off: small, bright and quick, heard often. No longer played: the
    # game now models this chime itself (tickTake in src/engine/synth.ts).
    'taskdone': (1.2, 3, 'Short rising three-note wooden marimba and glockenspiel chime ending in a tiny '
                         'twinkle, quest step complete notification for a cozy winter village game'),
    # A second voicing of that chime, so "Done" is not the very same sound every time. Its own name,
    # so regenerating it never overwrites the taskdone take that shipped.
    'taskdone_b': (1.2, 3, 'Short rising three-note celesta and kalimba chime with a soft sparkle at the '
                           'end, quest step complete notification for a cozy winter village game'),
    # A goal of the day's plan met: a little bigger than a task.
    'goaldone': (2.0, 3, 'Short warm celebratory flourish, soft french horns and glockenspiel landing on a '
                         'ringing major chord, goal achieved in a cozy winter village game'),
    # A building finished, a sale made, the furnace levelled up.
    'built': (1.6, 3, 'Two warm brass hand bell strokes, the second one higher, ringing out in cold '
                      'winter air, construction complete in a cozy village game'),
    # A felled tree: the trunk gives way; it hits the ground 0.8 s later.
    'treefall': (1.0, 3, 'Thick frozen pine trunk cracking and splintering, then a deep wooden creak as '
                         'the tree starts to topple, close up in a quiet snowy forest'),
    'treeland': (1.5, 3, 'Big pine tree crashing down into deep snow, a heavy muffled whump with branches '
                         'snapping and a soft spray of powder snow, quiet snowy forest'),
    # A step of the story ticked off, in place of the marimba tick: icicles, not a UI chime. Small, bright
    # and quick, heard often. No "notification" or "game" in the prompt, which pull towards stock dings.
    'stepdone': (0.9, 4, 'Two quick clear taps on hanging icicles, the second one higher, small rods of ice '
                         'struck lightly in frozen air, then a short crystalline shimmer of ice slivers tinkling '
                         'and settling, close mic, dry, bright'),
    # An animal's body hitting the snow when it dies, in three weights (Sfx.animalFall picks one by the
    # animal's size, and slows the heavy one down for a mammoth or a boss). Written as Foley: what falls,
    # onto what, heard how. Words like "impact", "game" or "cinematic" pull towards stock booms.
    'bodylight': (0.7, 4, 'Foley, close mic: a dead hare drops limp onto fresh powder snow, a soft muffled pat of '
                          'fur and a faint dry crunch, a few flakes settling, still frozen air, dry, no reverb'),
    'bodymid': (1.0, 4, 'Foley, close mic: the body of a wolf collapses onto its side in deep powder snow, a dull '
                        'muffled thump of fur and weight, snow crunching and packing underneath, loose powder '
                        'sliding off, still frozen air, dry, no reverb'),
    'bodyheavy': (1.4, 4, 'Foley, close mic: a heavy bear carcass slumps over into deep snow, a deep soft thud '
                          'more felt than heard, snow compacting and squeaking under the weight, a slow slide of '
                          'powder off thick fur, still frozen air, dry, no reverb'),
}


def generate(key: str, prompt: str, seconds: float, dst: pathlib.Path) -> None:
    body = json.dumps({'text': prompt + TAIL, 'duration_seconds': seconds, 'prompt_influence': 0.6}).encode()
    req = urllib.request.Request(API, body, {'xi-api-key': key, 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=120) as res:
            dst.write_bytes(res.read())
    except urllib.error.HTTPError as e:
        sys.exit(f'ElevenLabs refused ({e.code}): {e.read().decode(errors="replace")}')


def process(src: pathlib.Path, dst: pathlib.Path) -> None:
    """Trim the silence at both ends, fade the tail, peak-normalise to -1 dBFS, mono."""
    trim = ('silenceremove=start_periods=1:start_threshold=-48dB,'
            'areverse,silenceremove=start_periods=1:start_threshold=-58dB,afade=t=in:d=0.06,areverse')
    probe = subprocess.run(['ffmpeg', '-hide_banner', '-i', str(src), '-af', trim + ',volumedetect', '-f', 'null', '-'],
                           capture_output=True, text=True).stderr
    peak = float(re.search(r'max_volume: (-?[\d.]+) dB', probe).group(1))
    subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-i', str(src),
                    '-af', f'{trim},volume={-1 - peak:.2f}dB', '-ac', '1', '-ar', '44100', '-b:a', '128k', str(dst)],
                   check=True)


def main() -> None:
    key = os.environ.get('ELEVENLABS_API_KEY') or sys.exit('Set ELEVENLABS_API_KEY')
    names = sys.argv[1:] or list(SOUNDS)
    for name in names:
        seconds, takes, prompt = SOUNDS[name]
        for n in range(1, takes + 1):
            raw = RAW / f'{name}{n}.mp3'
            generate(key, prompt, seconds, raw)
            process(raw, OUT / raw.name)
            print(f'public/sfx/{raw.name}')


if __name__ == '__main__':
    main()
