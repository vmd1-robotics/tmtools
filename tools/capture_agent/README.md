# Capture agent

Runs on the AV laptop that receives the ATEM program/camera feed (issue #45). It
records matches with ffmpeg, cuts instant-replay clips on request and uploads
everything to the object store. It talks **only to the TMTools server**: commands
arrive over `/ws/agent`, uploads go through presigned PUT URLs the server issues.
It is not involved in playback (OBS plays clips from a browser source), and it may
run on a different machine from OBS.

## Setup (manual)

1. Install [ffmpeg](https://ffmpeg.org/) (with `ffprobe`) and Python 3.10+.
2. `pip install -r requirements.txt`
3. In TMTools **Settings → API keys**, create a key with only the **`capture:upload`**
   permission and copy it.
4. Find the ffmpeg input for the feed, e.g.
   - macOS: `ffmpeg -f avfoundation -list_devices true -i ""` → `-f avfoundation -framerate 30 -i "0:none"`
   - Windows: `ffmpeg -list_devices true -f dshow -i dummy` → `-f dshow -i video="Blackmagic WDM Capture"`
   - Linux: `-f v4l2 -i /dev/video0`
5. Run it:

```bash
python agent.py --server https://tm.example.com --key tmt_... --input "-f avfoundation -framerate 30 -i 0:none"
```

`TMTOOLS_SERVER`, `TMTOOLS_AGENT_KEY`, `CAPTURE_INPUT` and `CAPTURE_WORK_DIR` can be used instead of flags.
