<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->

# 8. Screens, Keys and Buttons

[Guide home](README.md) · Back: [Scanning](07-scanning.md) · Next: [Audio](09-audio.md)

## The keys

| Key | Press | Hold |
|---|---|---|
| **Green Menu / OK** | Open the menu, choose | Save a temporary change to the channel |
| **Red Back** | Back one step. On Home: stop scan, digital monitor and so on | Go to Home |
| **Up / Down** | Move in lists. On Home: channel, zone or talk target (you pick, below) | Repeat |
| **P1 / P2** (left and right) | On Home: previous / next zone, or what you set | What you set |
| **SK1** (under PTT) | **Monitor**: opens FM squelch; DMR digital monitor on or off | What you set |
| **SK2** | **Scan** on or off | What you set |
| **\*** | Quick settings tiles (power, slot, color code, monitor...) | Lock or unlock the keys |
| **#** | Actions for what is on screen | Talk target picker (DMR) |
| **0-9** | Numbers. In the menu, jump to that item | |

## Setting up the side keys

On the radio: **Settings > Keys**. In the CPS: the **Radio** tab, **Buttons**. Each of SK1, SK2, P1 and P2 has a
**press** and a **hold**. Some functions you can give them:

| Function | What it does |
|---|---|
| **Scan** | Start or stop a scan |
| **Scan: list / zone** | Switch the next scan between the zone's scan list and the zone's own channels |
| **Night mode** | Dim red or green screen for the dark. Works even with the keys locked |
| **Bright / Dark mode** | Switch the screen between light and dark colors |
| **Monitor** | Open squelch (FM) / digital monitor (DMR) |
| **Power level** | Step the transmit power |
| **Tone burst** | Send a 1750 Hz burst (FM) |
| **Emergency** | Send an emergency (hold only) |
| **TG name / number** | Switch how talkgroups are shown |

Picking a screen style or Night mode color in the CPS puts those functions on SK2 for you, if SK2 is free.

## Screen styles

Set on the **Radio** tab: **Display style** and **Mode**.

| Style | Looks like | Good for |
|---|---|---|
| **Standard** | The normal RadioFoundry screen, with the most details | Hams who want to see everything |
| **Tactical** | A military manpack: one color, boxes, CAPITAL LETTERS. The channel name is big | Field use. With Dark mode and green Night mode, it is easy on night vision |
| **Modern** | A public safety portable: clean, centered, a colored banner when something happens | Easy to read at a glance |

**Mode** is **Bright mode** (light background) or **Dark mode**. The menus take the same style.

A new radio shows **Modern** in **Bright mode**. Leave Display style at **Not set** and the radio shows Modern; leave Mode at
**Not set** and the radio keeps the mode it has.

Modern's banners: **orange** RX with the caller, **blue** TX, **red** EMERGENCY, **gray** SCAN with the list name. Each
banner also says its word, so you never need to tell colors apart.

**Modern's menu**: OK on Home opens the menu as a grid of colored tiles, one picture and name each, nine to a page
(dots under the grid when there are more). Up and Down move between the tiles, OK opens one, and the number keys still
open them directly (1 Contacts, 2 Messages and so on). On a small screen it stays a list.

**Home extras** (Radio tab) add a "LAST:" line with the last caller, and Modern's protocol line (`P25 TG 101 NAC 293`).

**Clock**: Modern shows the time from GPS. Set **Clock** to your hours from UTC (for example UTC-5 for Eastern
Standard Time). Daylight saving time is not applied. No GPS fix, no clock.

## Simple mode

Radio tab: **Home layout**, **Simple**. Home then shows only the zone and the channel name, big, like a commercial radio. No
frequency, no talkgroup, no color code clutter. When someone talks, it shows **who** (their name or ID) in large
letters. While you talk it shows TALKING and the time.

- **Talkgroup display** picks number and name, number only, or name only.
- A channel can hide the talkgroup line entirely (channel setting **Hide talkgroup (simple mode)**, or **Show talkgroup /
  group ID in simple mode** on the system). Good for an NXDN fleet with no talkgroups.

## Night mode

Night mode turns every color into shades of **red** or **green** and dims the backlight. Pick the color and the
brightness on the Radio tab (**Night mode**, **Night brightness**), and put **Night mode** on a key. It is off after a
power-up.

## Start screen

Radio tab, **Start screen**: the RadioWorks logo with your boot lines, your boot text large, or RadioFoundry's screen.
Boot lines 1 and 2 are on the Radio tab too.

## PTT and key lock

| Setting | Where | What it does |
|---|---|---|
| **PTT delay** | Radio tab | Waits this long after you press PTT before transmitting. Let go early and nothing is sent. Stops accidental key-ups |
| **PTT press / release tone** | Radio tab | A beep in your speaker when you press and let go of PTT. For the press: On, **PTT tone A** (four quick notes) or **PTT tone B** (one short beep), like other commercial radios' talk permit |
| **Auto lock** | Radio tab, or Settings > Key lock | Locks the keys after this many seconds |
| **PTT when locked** | Radio tab, or Settings > Key lock | Lets PTT work while the keys are locked |
| **Up/Down on Home** | Radio tab, or Settings > Keys | Up and Down change the channel, the zone, or the talk target |

Hold **\*** to lock or unlock the keys.
