#!/usr/bin/env python3
"""Video reader: what a video SAYS (its transcript) and what it SHOWS (frames), from a link or a file.

The same way the Topic Engine reads Instagram reels, YouTube videos and X clips (Hamed, Dec 10 2026:
«this ability I want to use in other chats and sessions»), as one script with no app around it:

  1. the video: a link is downloaded with yt-dlp (YouTube, Shorts, Instagram, TikTok, X, Facebook…),
     a local file is used as it is; its title, account, date and caption are kept
  2. the sound is taken out by ffmpeg (16 kHz mono mp3, cut in pieces if it is long)
  3. the words: Groq's Whisper (GROQ_API_KEY, free), else OpenAI (OPENAI_API_KEY), else
     faster-whisper on this machine if installed, else the platform's own captions
  4. the look: frames at every scene change plus an even spread over the whole video, one
     contact sheet of all of them, so a model can describe the setting, people, text on screen,
     colours and pace
  5. report.md with everything, in the output folder

  python3 video_reader.py <link or file> [--out DIR] [--frames 16] [--lang fa|en|auto]
                          [--cookies-from-browser chrome] [--no-frames] [--no-transcript]

Needs ffmpeg and yt-dlp (pip install yt-dlp). Only public videos, or the user's own: nothing here
gets past a login wall; an Instagram post that needs a login is read with the user's own browser
session (--cookies-from-browser) or from the saved file.
"""

import argparse
import json
import math
import os
import re
import shutil
import subprocess
import sys
import urllib.request
import uuid

GROQ_URL = "https://api.groq.com/openai/v1/audio/transcriptions"
OPENAI_URL = "https://api.openai.com/v1/audio/transcriptions"
PIECE_SECONDS = 600  # ten minutes of 48 kb/s mp3 is about 3.6 MB, far under the 25 MB limit


def run(cmd, **kw):
    return subprocess.run(cmd, check=True, capture_output=True, text=True, **kw)


def need(tool):
    if not shutil.which(tool):
        sys.exit(f"{tool} is not installed. Install it first (see SETUP in the README).")


def say(msg):
    print(msg, file=sys.stderr, flush=True)


# ── 1. the video ────────────────────────────────────────────────────────────────
def fetch(source, out, cookies=None):
    if os.path.isfile(source):
        dst = os.path.join(out, "video" + os.path.splitext(source)[1].lower())
        shutil.copyfile(source, dst)
        return dst, {"source": os.path.abspath(source)}
    ytdlp = shutil.which("yt-dlp") or [sys.executable, "-m", "yt_dlp"]
    base = ytdlp if isinstance(ytdlp, list) else [ytdlp]
    cmd = base + [
        "-f", "bv*[height<=720]+ba/b[height<=720]/b",
        "--merge-output-format", "mp4",
        "-o", os.path.join(out, "video.%(ext)s"),
        "--write-info-json", "--no-playlist",
        "--write-subs", "--write-auto-subs", "--sub-langs", "fa.*,en.*,orig", "--sub-format", "vtt",
        "--ignore-errors", "--no-warnings",
        source,
    ]
    if cookies:
        cmd[len(base):len(base)] = ["--cookies-from-browser", cookies]
    say("downloading…")
    r = subprocess.run(cmd, capture_output=True, text=True)
    vids = [f for f in os.listdir(out) if f.startswith("video.") and f.split(".")[-1] in ("mp4", "webm", "mkv", "mov")]
    if not vids:
        tail = (r.stderr or r.stdout).strip().splitlines()[-3:]
        msg = ("could not download the video:\n" + "\n".join(tail) +
               "\nIf it needs a login (often Instagram), add --cookies-from-browser chrome, or save the video and pass the file.")
        # YouTube refuses the file to many cloud machines but still gives its captions: keep going on those
        if not any(f.endswith(".vtt") for f in os.listdir(out)):
            sys.exit(msg)
        say(msg + "\nGoing on with the platform's captions only (no frames).")
    meta = {}
    info = os.path.join(out, "video.info.json")
    if os.path.exists(info):
        d = json.load(open(info, encoding="utf-8"))
        meta = {k: d.get(k) for k in ("title", "uploader", "channel", "upload_date", "duration", "webpage_url", "description", "view_count", "like_count", "comment_count")}
        os.remove(info)
    return (os.path.join(out, vids[0]) if vids else None), meta


def duration_of(path):
    r = run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", path])
    try:
        return float(r.stdout.strip())
    except ValueError:
        return 0.0


# ── 2-3. the words ──────────────────────────────────────────────────────────────
def audio_pieces(video, out, dur):
    pieces = []
    n = max(1, math.ceil(dur / PIECE_SECONDS)) if dur else 1
    for i in range(n):
        p = os.path.join(out, f"audio_{i:02d}.mp3")
        cmd = ["ffmpeg", "-y", "-v", "error"]
        if n > 1:
            cmd += ["-ss", str(i * PIECE_SECONDS), "-t", str(PIECE_SECONDS)]
        cmd += ["-i", video, "-vn", "-ac", "1", "-ar", "16000", "-b:a", "48k", p]
        try:
            run(cmd)
        except subprocess.CalledProcessError:
            return []  # no sound track
        pieces.append((p, i * PIECE_SECONDS))
    return pieces


def post_audio(url, key, model, path, lang, verbose):
    boundary = uuid.uuid4().hex
    fields = {"model": model, "response_format": "verbose_json" if verbose else "json", "temperature": "0"}
    if lang and lang != "auto":
        fields["language"] = lang
    body = b""
    for k, v in fields.items():
        body += f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode()
    body += f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="audio.mp3"\r\nContent-Type: audio/mpeg\r\n\r\n'.encode()
    body += open(path, "rb").read() + f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request(url, data=body, headers={"Authorization": f"Bearer {key}", "Content-Type": f"multipart/form-data; boundary={boundary}"})
    with urllib.request.urlopen(req, timeout=600) as r:
        return json.loads(r.read().decode())


def transcribe(pieces, lang):
    """[(start, end, text)] and which way it was read."""
    ways = []
    if os.environ.get("GROQ_API_KEY"):
        ways.append(("Groq whisper-large-v3", GROQ_URL, os.environ["GROQ_API_KEY"], "whisper-large-v3", True))
    if os.environ.get("OPENAI_API_KEY"):
        ways.append(("OpenAI whisper-1", OPENAI_URL, os.environ["OPENAI_API_KEY"], "whisper-1", True))
    for name, url, key, model, verbose in ways:
        try:
            segs = []
            for path, offset in pieces:
                d = post_audio(url, key, model, path, lang, verbose)
                if d.get("segments"):
                    segs += [(offset + s["start"], offset + s["end"], s["text"].strip()) for s in d["segments"]]
                elif d.get("text"):
                    segs.append((offset, offset, d["text"].strip()))
            return segs, name
        except Exception as e:  # try the next way
            say(f"{name} failed: {e}")
    try:
        from faster_whisper import WhisperModel  # optional, runs on this machine
        model = WhisperModel(os.environ.get("WHISPER_MODEL", "small"), compute_type="int8")
        segs = []
        for path, offset in pieces:
            out, _ = model.transcribe(path, language=None if lang in (None, "auto") else lang)
            segs += [(offset + s.start, offset + s.end, s.text.strip()) for s in out]
        return segs, "faster-whisper (local)"
    except ImportError:
        pass
    return [], ""


def captions(out):
    """The platform's own captions (yt-dlp's .vtt), when nothing could transcribe."""
    vtts = sorted(f for f in os.listdir(out) if f.endswith(".vtt"))
    if not vtts:
        return [], ""
    pick = next((f for f in vtts if ".fa" in f), None) or next((f for f in vtts if ".en" in f), vtts[0])
    segs, last = [], ""
    t = None
    for line in open(os.path.join(out, pick), encoding="utf-8"):
        m = re.match(r"(\d+):(\d+):([\d.]+) -->", line) or re.match(r"(\d+):([\d.]+) -->", line)
        if m:
            g = [float(x) for x in m.groups()]
            t = g[0] * 3600 + g[1] * 60 + g[2] if len(g) == 3 else g[0] * 60 + g[1]
            continue
        text = re.sub(r"<[^>]+>", "", line).strip()
        if t is not None and text and text != last and not text.startswith(("WEBVTT", "Kind:", "Language:")):
            segs.append((t, t, text))
            last = text
    return segs, f"platform captions ({pick})"


def stamp(s):
    s = int(s)
    return f"{s // 60:02d}:{s % 60:02d}" if s < 3600 else f"{s // 3600}:{s % 3600 // 60:02d}:{s % 60:02d}"


# ── 4. the look ─────────────────────────────────────────────────────────────────
def scene_times(video, threshold=0.3):
    r = subprocess.run(["ffmpeg", "-v", "info", "-i", video, "-vf", f"select='gt(scene,{threshold})',showinfo", "-an", "-f", "null", "-"], capture_output=True, text=True)
    return [float(m) for m in re.findall(r"pts_time:([\d.]+)", r.stderr)]


def frames(video, out, dur, count):
    fdir = os.path.join(out, "frames")
    os.makedirs(fdir, exist_ok=True)
    even = [dur * (i + 0.5) / count for i in range(count)] if dur else [0]
    times = sorted(set(round(t, 1) for t in scene_times(video) + even))
    picked = []
    for t in times:  # scene changes and the even spread, never two within 1.5 s
        if not picked or t - picked[-1] >= 1.5:
            picked.append(t)
    if len(picked) > count:  # keep an even choice of them
        step = len(picked) / count
        picked = [picked[int(i * step)] for i in range(count)]
    files = []
    for i, t in enumerate(picked):
        f = os.path.join(fdir, f"{i + 1:02d}_{stamp(t).replace(':', '-')}.jpg")
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", str(t), "-i", video, "-frames:v", "1", "-vf", "scale=768:-2", "-q:v", "3", f], capture_output=True)
        if os.path.exists(f):
            files.append((t, f))
    if files:  # one picture of them all, four across
        cols = 4
        rows = math.ceil(len(files) / cols)
        lst = os.path.join(fdir, "list.txt")
        with open(lst, "w") as fh:
            for _, f in files:
                fh.write(f"file '{os.path.abspath(f)}'\n")
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", lst, "-vf", f"scale=384:-2,tile={cols}x{rows}:padding=6:color=white", "-frames:v", "1", os.path.join(out, "contact_sheet.jpg")], capture_output=True)
        os.remove(lst)
    return files


# ── 5. the report ───────────────────────────────────────────────────────────────
def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("source", help="a video link or a local video file")
    ap.add_argument("--out", help="output folder (default: ./video-read-<id>)")
    ap.add_argument("--frames", type=int, default=16, help="how many frames to keep (default 16)")
    ap.add_argument("--lang", default="auto", help="spoken language: fa, en or auto (default)")
    ap.add_argument("--cookies-from-browser", dest="cookies", help="read a login-only post with your own browser session, e.g. chrome")
    ap.add_argument("--no-frames", action="store_true")
    ap.add_argument("--no-transcript", action="store_true")
    a = ap.parse_args()
    need("ffmpeg")
    need("ffprobe")

    out = a.out or os.path.abspath(f"video-read-{uuid.uuid4().hex[:6]}")
    os.makedirs(out, exist_ok=True)
    video, meta = fetch(a.source, out, a.cookies)
    dur = duration_of(video) if video else float(meta.get("duration") or 0)
    say(f"video: {os.path.basename(video) if video else '(not downloaded)'}, {stamp(dur)}")

    segs, way = [], ""
    if not a.no_transcript:
        pieces = audio_pieces(video, out, dur) if video else []
        if pieces:
            say("transcribing…")
            segs, way = transcribe(pieces, a.lang)
        if not segs:
            segs, way = captions(out)
        for p, _ in pieces:
            os.remove(p)
        with open(os.path.join(out, "transcript.txt"), "w", encoding="utf-8") as fh:
            fh.write("\n".join(s[2] for s in segs) + "\n")

    shots = [] if a.no_frames or not video else frames(video, out, dur, max(1, a.frames))

    lines = ["# Video read", ""]
    for k in ("title", "uploader", "channel", "upload_date", "webpage_url", "source", "view_count", "like_count", "comment_count"):
        if meta.get(k):
            lines.append(f"- **{k}**: {meta[k]}")
    lines.append(f"- **duration**: {stamp(dur)}")
    if meta.get("description"):
        lines += ["", "## Caption / description", "", meta["description"].strip()]
    if not a.no_transcript:
        lines += ["", f"## What is said ({way or 'nothing could be transcribed: set GROQ_API_KEY or OPENAI_API_KEY'})", ""]
        lines += [f"[{stamp(s[0])}] {s[2]}" for s in segs] or ["(no speech found)"]
    if shots:
        lines += ["", "## Frames", "", "contact_sheet.jpg shows all of them at once.", ""]
        lines += [f"- {stamp(t)}: frames/{os.path.basename(f)}" for t, f in shots]
    open(os.path.join(out, "report.md"), "w", encoding="utf-8").write("\n".join(lines) + "\n")
    print(out)


if __name__ == "__main__":
    main()
