---
name: download-monitor
description: Check the state of downloads and acquisition jobs, find stalled or failed ones, and explain what to do next. Use when the user asks how a download is going, why something has not appeared in the library, or to resume a failed job.
---

# Download monitor

Use Core's download and pipeline tools. They exist only when the downloader and file manager are configured.

## Check progress

- Start inspections with `download_list` and `view: "summary"` to find errors and stalled downloads. A task can have the `no_progress` badge while still downloading. Use `filter: "no_progress"` or `"errored"` to narrow the results.
- For a named task, use `view: "full"` with an optional phase filter or category. Follow `page.nextOffset` as `offset` with the same view and filters. Report unreachable engines, limited windows and unread pages. The recent aria2 window cannot establish that the entire history is clear.
- Pass the task's exact `ref` to `download_status` for progress, state and paths. Refresh expired references with `download_list`. A task only counts as finished when it reports completed.
- `pipeline_status` lists acquisition jobs, their stage, attempt counts, log and any failure advice. Pass `jobId` for one job.

## Find what is stuck

- For a task the user selected, send its `ref` to `download_pause` or `download_resume`. For several tasks send `refs` with up to 20 references. Check the live capabilities. Both actions keep the task and its files and require approval. A finished torrent resumes as seeding.
- Use `download_delete` only when the user asks to remove a task. Specify `deleteFiles` explicitly. Use `false` to keep files. Use `true` only with the user's approval for irreversible file deletion and the `remove_with_files` capability. Ask if the user did not specify. Queue removal cannot establish that files were erased.
- Report the receipt's verification status. If the result is `unknown` or `unverified`, check `download_list` or `download_status` before any further action. Never automatically resubmit a write.
- A job that is not done and not failed can move forward: call `pipeline_advance` with its `jobId`. It performs whatever step is possible now and never blocks, so call it again later rather than in a tight loop.
- A failed job carries a reason and advice. Report both to the user and fix the stated cause before advancing again; advancing without a fix repeats the failure.
- If a completed download is not in the library, inspect the folder with `files_list` (absolute `path`) and then check the media server with `emby_search` or `jellyfin_search` before saying where the break is. `library_scan` is the approval-gated way to ask the server to rescan; scanning is asynchronous, so verify with a search afterwards.

## Report

State what the tools returned: task name, state, progress, and the stage a job is in. Do not infer completion, speed, or a cause the tools did not show. If a tool is unavailable, that downloader or file manager is not configured.
