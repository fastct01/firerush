#!/usr/bin/env python3
"""Make the heavy body-fall sounds (a bear, a musk ox, a moose dropping in the snow) from the
recorded ElevenLabs tree-crash takes, until tools/gen_sfx.py can make real ones (bodyheavy,
which needs an API key):

    /opt/homebrew/bin/python3 tools/derive_bodyfall.py

The crash of a pine into deep snow opens with a deep, muffled whump and then crackles with
snapping branches for half a second. This keeps the whump: the body is low-passed so the
branches are gone, a short burst of the original highs is left on the impact for the crunch
of the snow, and the whole is pitched down so it sounds like a heavy body rather than a trunk.
Two takes, two pitches each: public/sfx/bodyheavy1..4.mp3, which src/engine/audio.ts plays
(bodyHeavy) for anything with a body radius of 0.65 tiles or more. Needs ffmpeg and numpy.
"""
import pathlib
import subprocess

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / 'tools' / 'sfx-source'
OUT = ROOT / 'public' / 'sfx'
SR = 44100
# Loudest 200 ms, before the game's own gain (1.1 for bodyHeavy): about -16 dB in the game,
# a touch under the tree crash it came from.
TARGET_RMS = 10 ** (-16 / 20) / 1.1

# (source take, start offset s, pitch factor)
TAKES = [('treeland2.mp3', 0.03, 0.86), ('treeland3.mp3', 0.0, 0.86), ('treeland2.mp3', 0.03, 0.95), ('treeland3.mp3', 0.0, 0.78)]

CHAIN = (
    '[0]aresample={sr},asplit=2[a][b];'
    '[a]lowpass=f=900,lowpass=f=1300[lo];'                         # the whump, without the branches
    '[b]highpass=f=1000,afade=t=out:st=0.02:d=0.07,volume=0.35[hi];'  # a moment of snow crunch on the impact
    '[lo][hi]amix=inputs=2:normalize=0,asetrate={sr}*{pitch},aresample={sr},'
    'afade=t=out:st=0.3:d=0.45,atrim=end=0.8'
)


def pcm(args: list[str]) -> np.ndarray:
    raw = subprocess.run(['ffmpeg', '-v', 'error', *args, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32)


def loudest(x: np.ndarray) -> float:
    w = int(0.2 * SR)
    return max(np.sqrt((x[i:i + w] ** 2).mean()) for i in range(0, max(1, len(x) - w), SR // 100))


def main() -> None:
    for n, (src, start, pitch) in enumerate(TAKES, 1):
        dst = OUT / f'bodyheavy{n}.mp3'
        chain = CHAIN.format(sr=SR, pitch=pitch)
        x = pcm(['-ss', str(start), '-i', str(SRC / src), '-filter_complex', chain])
        gain = min(TARGET_RMS / loudest(x), 0.89 / max(1e-6, float(np.abs(x).max())))  # never past -1 dBFS
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-ss', str(start), '-i', str(SRC / src), '-filter_complex', f'{chain},volume={gain:.4f}',
                        '-ac', '1', '-ar', str(SR), '-b:a', '128k', str(dst)], check=True)
        print(f'{dst.relative_to(ROOT)}  from {src} at {pitch:.2f}x  ({20 * np.log10(loudest(x) * gain * 1.1):.1f} dB in game)')


if __name__ == '__main__':
    main()
