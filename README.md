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
- New: paste a finished script and pick where it renders: Kaggle, or the laptop (you approve the imported script first;
  the Channel must match the script's CHANNEL: line). Or give a topic only, so the laptop writes the script.
  The laptop choice appears only when the deployed backend has the laptop route (topic2video PR 29).
- Queue: live status every 30 s, Approve or Reject (laptop scripts), Retry failed.
- Done (laptop): a link to the job's private Drive folder (video + upload kit), when the laptop has `DRIVE_REMOTE`.
- Retry sends a failed job back where it came from: a pasted laptop script to the laptop, a Kaggle job to Kaggle.
- Done (Kaggle): download links for phone-720p.mp4, master-1440p.mp4, thumbnail.png and youtube.txt, with a Copy button for the upload kit.
