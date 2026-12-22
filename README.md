# T2V Studio

A small installable web app (PWA) for running the topic2video queue from your phone or laptop. It contains only screens: no keys, no pipeline code. Your Sheet URL and secret are saved on your device only.

## Install
Open the GitHub Pages link, then:
- Android (Chrome): menu ⋮ > Install app
- iPhone (Safari): Share > Add to Home Screen
- Windows/Mac (Chrome or Edge): the install icon in the address bar

## Connect once
Setup tab: paste the Sheet web-app URL and SECRET (same as SHEET_URL / SHEET_SECRET in the laptop's .env).
Needs the `submit` and `files` actions in `sheet/apps_script.gs` of the topic2video repo (redeploy the web app as a New version after updating).

## What it does
- Now (opens first): is the laptop worker on, the job it is working on with stage, percent, time left and its last
  log line (refreshes every 15 s), how many scripts need your review, and today's done/failed counts.
  Pause queue / Resume queue: the current job finishes, no new one starts. Needs topic2video's updated
  `sheet/apps_script.gs` (heartbeat with `job`, `pause` action); with an older Sheet script these parts stay hidden.
- Several devices (topic2video's multi-device Sheet script): Now shows a live card for every device that is working,
  and a Devices card (on or off, what each one does). A job's screen says which device has it.
- Channels: the devices report their channels (name, usual length, colour). New offers them as a list and fills the
  channel's usual length; Queue has a chip per channel to show one channel's jobs. Older Sheet scripts: the list comes
  from the channels already in the queue.
- Quality check: a finished laptop video carries a QA result in its Stats (passed, worth a look, failed, with the
  reasons). Done jobs show it in the list, the job screen lists the reasons.
- New channel (New tab, under Send): folder name, niche (pick one or describe it), and optional name on YouTube,
  voice, colour, length and audience. Every laptop then sets the channel up by itself within a minute or two: its own
  voice and colour, the niche's thumbnail layout, a ChatGPT prompt, banner and profile picture. Needs topic2video's
  `sheet/apps_script.gs` with `new_channel`; with an older Sheet script the form stays hidden.
- Auto-update (topic2video's Sheet script with `update_ctl`): the Devices card shows the code each laptop runs and
  its update state (for example `3f2a1c9 trial`), with Undo update: that laptop goes back to the code it had before
  its last auto-update, between jobs, and skips that update until a newer one. With an older Sheet script it stays hidden.
- Laptop (New video, with the same Sheet script): pick which laptop renders the job, or Auto for the first free one.
  If the picked laptop is off for 30 minutes, another one takes the job.
- New: paste a finished script and pick where it renders: Kaggle, or the laptop (you approve the imported script first;
  the Channel must match the script's CHANNEL: line). Or give a topic only, so the laptop writes the script.
  The laptop choice appears only when the deployed backend has the laptop route (topic2video PR 29).
- Queue: live status every 30 s, Approve or Reject (laptop scripts), Retry failed.
- Done (laptop): the video's folder on the laptop (shown in Notes). Videos are never uploaded to Drive.
- Uploaded (job screen, laptop videos): after you put the video on YouTube, press Uploaded and confirm. The laptop worker
  deletes that video's big files (video, audio, pictures, work files) and keeps script, notes and stats; Notes then say
  how much space was freed. Needs topic2video's updated `sheet_worker.py` (the laptop) to do the deleting.
- Retry sends a failed job back where it came from: a pasted laptop script to the laptop, a Kaggle job to Kaggle.
- Done (Kaggle): download links for phone-720p.mp4, master-1440p.mp4, thumbnail.png and youtube.txt, with a Copy button for the upload kit.
- Stats (job screen, after a job ends): total time, where it ran, video length, cost (script writing; rendering is free), and how long
  each render stage took (voice, picking visuals, shots, captions, final video, thumbnails). The Done list shows "took N min".
  Needs topic2video's `Stats` column (written by the laptop worker and cloudTick).
- Move to Kaggle / Move to laptop (job screen): for pasted scripts only, before the laptop starts rendering. Moving a running
  Kaggle job to the laptop does not stop the Kaggle run; its result is ignored. Needs the `move` action in the Sheet script.
- Job controls (job screen; needs topic2video's `jobctl` action in `sheet/apps_script.gs`):
  - Pause job / Resume job: one job only. A running import or render stops within about a minute; Resume puts it
    back (a render carries on from its finished steps). A script Claude is writing finishes first.
  - Reject: at any stage, not only at review. A running step stops. Reject video on a finished laptop video deletes
    its files on that laptop. On a Kaggle job the run is not stopped; its result is ignored. Retry brings it back.
  - Hand to <laptop> (only laptops that are on and not paused; Hand to another laptop with three or more): a pasted laptop script, or a topic not started,
    goes to the other laptop. A running render stops; the other laptop reads the script again and renders it if you
    had approved it. A script Claude wrote on a laptop, and a finished video, stay on their laptop.
- Devices card (Now): Pause / Resume per device. That device finishes its current job and starts nothing new; the
  others carry on. Pause queue still pauses every device.
- Channels per laptop (Devices card): Change sets the channels a laptop renders (empty = every channel). It then starts
  only new jobs of those channels. A job nobody takes shows "no laptop takes this channel" and counts in Needs you.
- Disk and charger (Devices card): each laptop's free disk and whether it is on the charger or on battery, in red when
  disk is under 20 GB or battery at 25% or less. The Sheet sends one phone alert when that happens (ntfy).
- Now when the Sheet can't be reached: the error and the time of the last good update, and no old "devices on" data.
- New video draft: kept on this device while you type, back after a reload or a closed app, cleared only after a good send.
  Each video carries one submit id; sending again after a timeout reuses it, so the Sheet (topic2video's `sheet/apps_script.gs`
  with `submitId`) never adds it twice. Render on shows only for a pasted script (a topic alone always goes to a laptop).
- Job ids: with topic2video's Sheet script that has `jobIds`, every action on a job (Approve, Reject, Retry, Uploaded,
  job controls, Move, files) carries the job's permanent id. If the Sheet was sorted or rows were deleted, the Sheet
  refuses it ("This job moved to row N... Nothing was changed") and the app reads the queue again. Older scripts: as before.
- "Keep ... awake" names the laptop: the one with the job (or it was sent to), else the laptops that are on.
- Tests: `node tests/<name>.cjs`; GitHub runs all of them on every push, including a headless Chrome test of Now offline.
- New: a channel typed that no device has yet says "New channel: the laptop sets up its folder when the job starts."
- Needs you: a red count on the Queue button (and on the installed app's icon where the phone supports it) for scripts waiting
  for approval, jobs that failed in the last 24 h, and Kaggle jobs not started after 30 minutes. Filter "Needs you" lists them.
- Phone alerts (Setup): the app cannot push alerts by itself while closed, so alerts go through the free ntfy app.
  Install ntfy, subscribe to a long topic name only you know, set it as Script Property `NTFY_TOPIC` (Apps Script),
  then tap Send test alert. The laptop's alerts go through the same Script Property, so leave `NTFY_TOPIC` empty in its .env.
