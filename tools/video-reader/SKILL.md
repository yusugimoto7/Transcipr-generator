---
name: video-reader
description: Read any video (Instagram reel, YouTube or Shorts, TikTok, X, Facebook, or a local file) as its transcript, caption and a set of frames, then analyse what it says and how it looks. Use whenever the user gives a video link or file and wants its words, a summary, a rewrite of its script, or an analysis of its visual style, setting, editing pace or on-screen text.
---

# Video reader

`video_reader.py` (next to this file) turns a video into:

- `report.md`: title, account, date, caption, the transcript with [mm:ss] times, the frame list
- `transcript.txt`: the words alone
- `frames/NN_mm-ss.jpg`: a frame at every scene change plus an even spread (default 16)
- `contact_sheet.jpg`: all frames on one picture
- `video.mp4`: the file itself

## Run it

```bash
python3 ~/.claude/skills/video-reader/video_reader.py "<link or file>" --out ./video-read
```

Options: `--frames 24` for more frames, `--lang fa` (or `en`) when the language is known (better for Persian), `--cookies-from-browser chrome` for a post that needs the user's own login (Instagram often does), `--no-frames`, `--no-transcript`.

Transcription uses `GROQ_API_KEY` (free, whisper-large-v3), else `OPENAI_API_KEY`, else `faster-whisper` if installed, else the platform's captions. If none worked, the report says so: tell the user which key to set.

## Then

1. Read `report.md`.
2. Look at `contact_sheet.jpg` first, then the single frames that matter (open them with the Read tool; they are pictures).
3. Answer what the user asked. For a visual analysis cover: setting and background, people (how many, framing, eye line), on-screen text and captions (copy them exactly), colours and lighting, graphics and b-roll, cut pace (frames that change often = fast cuts), and the hook in the first seconds.

## Rules

- What the video says comes only from the transcript and caption; never invent words or numbers that are not there. A part the transcript could not read is said to be unreadable.
- Describe frames from what is visible; do not guess who a person is.
- Only public videos or the user's own. No ways around a login wall other than the user's own browser session.
- If the download fails (YouTube sometimes refuses cloud machines), ask the user to save the video and pass the file, or run it on their own computer.
