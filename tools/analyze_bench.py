"""Summarise and plot Firerush benchmark exports (JSON from the Lab panel or window.__benchResult).

Usage:
    python tools/analyze_bench.py results/*.json [--out plots/]

Prints median / p95 / p99 frame, work, heat and readback-block times per run, the readback
latency, and writes a frame-time CDF and a per-frame trace for each run.
"""
import argparse
import json
import pathlib

import matplotlib.pyplot as plt
import pandas as pd

WARMUP_FRAMES = 60


def load(path: pathlib.Path) -> tuple[str, pd.DataFrame, dict]:
    data = json.loads(path.read_text())
    cfg = data["config"]
    scene = cfg.get("scene", "settlement")
    label = f"{scene} | {data['solverActual']} | {cfg['readback']} | q{cfg['quality']} | {path.stem}"
    df = pd.DataFrame(data["samples"]).iloc[WARMUP_FRAMES:]
    return label, df, data


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("files", nargs="+", type=pathlib.Path)
    ap.add_argument("--out", type=pathlib.Path, default=pathlib.Path("plots"))
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)

    rows = []
    fig_cdf, ax_cdf = plt.subplots(figsize=(7, 4))
    for f in args.files:
        label, df, data = load(f)
        row = {"run": label, "device": data["device"]["renderer"], "grid": int(df["gridSize"].median())}
        for col in ["frameMs", "workMs", "heatMs", "gpuMs", "readbackBlockMs", "readbackLatencyFrames"]:
            s = df[col]
            if col == "gpuMs":
                s = s[s > 0]
            row[f"{col}_med"] = s.median()
            row[f"{col}_p99"] = s.quantile(0.99)
        row["missed_frames_%"] = 100 * (df["frameMs"] > 1000 / 60 * 1.25).mean()
        # The siege benchmark's load: mutants on the field and sprites drawn (older exports have neither).
        for col in ["mobs", "sprites"]:
            if col in df:
                row[f"{col}_med"] = df[col].median()
                row[f"{col}_max"] = df[col].max()
        rows.append(row)

        xs = df["workMs"].sort_values().to_numpy()
        ax_cdf.plot(xs, [i / len(xs) for i in range(len(xs))], label=label)

        fig, ax = plt.subplots(figsize=(9, 3))
        ax.plot(df["frame"], df["frameMs"], lw=0.6, label="frame interval")
        ax.plot(df["frame"], df["workMs"], lw=0.6, label="CPU work")
        ax.axhline(1000 / 60, color="k", ls="--", lw=0.8, label="16.7 ms budget")
        ax.set_xlabel("frame")
        ax.set_ylabel("ms")
        ax.set_title(label, fontsize=8)
        ax.legend(fontsize=7)
        fig.tight_layout()
        fig.savefig(args.out / f"{f.stem}_trace.png", dpi=150)
        plt.close(fig)

    ax_cdf.axvline(1000 / 60, color="k", ls="--", lw=0.8)
    ax_cdf.set_xlabel("CPU work per frame (ms)")
    ax_cdf.set_ylabel("cumulative fraction")
    ax_cdf.legend(fontsize=6)
    fig_cdf.tight_layout()
    fig_cdf.savefig(args.out / "work_cdf.png", dpi=150)

    table = pd.DataFrame(rows)
    pd.set_option("display.width", 200)
    print(table.round(3).to_string(index=False))
    table.to_csv(args.out / "summary.csv", index=False)


if __name__ == "__main__":
    main()
