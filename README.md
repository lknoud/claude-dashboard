# Dashboard: a live side panel for Claude Code

A Claude Code mod that keeps a **Dashboard** pane next to the chat and updates it live:

- **Active agent counter** at the top.
- **Your agents**: the main session and every subagent, with its name, what it is doing right now (for example "Running npm test" or "Reading register.tsx"), and a status badge: **Running**, **Waiting** or **Done**.
- **Tasks running**: your task list with a progress bar for each task and an "x of y done" count.

Warm minimal design: cream background, coral and red accents, serif title (the terminal draws the title in bold coral, since it has no serif font). Minimized in the desktop app, it shows a small glance card.

## Install

At the prompt of a terminal session:

```
/plugin install dashboard --marketplace lknoud/claude-dashboard
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session).

From a shell:

```
claude plugin install dashboard --marketplace lknoud/claude-dashboard
```

This repository is private: installing it needs read access to it on GitHub and a git credential for github.com on your machine (an SSH key, or `gh auth login` then `gh auth setup-git`).

## Opening and closing the panel

The panel opens by itself when a session starts.

| You want to | Type |
| --- | --- |
| Toggle it | `/dashboard` |
| Open it | `/dashboard open` |
| Close it | `/dashboard close` (or click the pane's close mark) |

In the terminal, the pane docks beside the chat in fullscreen mode on a wide enough window, and sits above the prompt otherwise.

## How it updates

It refreshes whenever an agent starts, uses a tool or finishes, and whenever a task is created or updated (TaskCreate, TaskUpdate, TaskList or TodoWrite), and it checks the agent list every 2 seconds. A task in progress shows a moving bar, or an exact percentage when its metadata carries a `progress` figure from 0 to 100.
