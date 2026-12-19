<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->

# 2. How the Programming Software Is Laid Out

[Guide home](README.md) · Back: [Getting started](01-getting-started.md) · Next: [FM](03-fm.md)

RadioWorks programs the way a commercial radio's CPS does. If you have used a KPG-style CPS, it will feel familiar. If you have only used a Baofeng
or TYT CPS, read this page first. It saves a lot of confusion.

## The big idea: systems, then channels, then zones

You build a codeplug in three layers:

1. **Systems** group channels that work the same way: "Club DMR", "County P25", "Ham FM". A system has one
   **protocol** (Analog, DMR, NXDN, P25, P25 Trunked or DMR Trunked). Settings shared by all its channels live on the
   system: time-out timer, squelch, the talkgroups it scans, the radio ID.
2. **Channels** live inside a system. A channel is one frequency set up one way: receive and transmit frequencies,
   tones or codes, power, and who it talks to.
3. **Zones** are what you see on the radio. A zone is a list of up to 100 channels you switch between with the channel
   knob. A zone can mix channels from any system and any mode.

A channel can sit in more than one zone. Change it once in its system, and every zone that uses it changes too.

## The tabs

| Tab | What you do there |
|---|---|
| **Radio** | Settings for the whole radio: your DMR ID, radio name, start screen, screen style, keys, PTT tones, audio, NXDN alias |
| **Mode/Channel** | Make systems and their channels. Pick a system on the left, then add or edit channels on the right |
| **Zone** | Make zones and put channels in them, in the order you want on the knob |
| **Scan** | Make scan lists (with priority channels) and pick which list each zone scans |
| **Talkgroups** | The talkgroups your channels call, in folders: Conventional or Trunked, then a group (like "MHB" with TGs 1-6) or a single talkgroup |
| **Contacts** | Radios: a unit ID, the name to show for it and its zone, in the same kind of folders. A group of radios can be a channel's contact list |
| **Problems** | Things the editor found wrong, like a channel with no frequency. Click a problem to jump to it. Fix these before you write |

Click **Show advanced tabs** to see the raw tables (Zones, Contact table, RX Group Lists, Systems and more). You rarely
need them.

## Talkgroups and contacts in folders

Both tabs work like folders on a computer. Pick **Conventional** (or a trunked system under **Trunked**) on the left,
then use **New** on the right.

- **A group**: tick "A group of talkgroups" (or "A group of radios"), give it a name and a mode, and press Create. Then
  add talkgroups to it one at a time, or type a range (From 1, To 6) and press **Add a range**.
- **A single**: leave the box unticked, give it a name and a number, and press Create.

Example: a group **MHB**, mode DMR, with TGs 1 to 6. Rename each one in the table (1 Local, 2 Statewide and so on).
Every talkgroup in the group is DMR. A talkgroup has no timeslot: set the timeslot on the channel that talks to it.

Tick the group's **Systems** (the Mode/Channel systems that use it). A channel of a ticked system then lists only those
talkgroups in its TX Contact list, instead of every contact in the codeplug. **Show all** at the bottom of the list
brings back the full list. A Mixed system's DMR channels list its DMR groups, its NXDN channels its NXDN groups.

On the Contacts tab, a group like **Fire units** holds the radios you want names for. A radio can be in any number of
zones: tick them in its **Zones** list. In **Mode/Channel**, pick a
channel and set its **Contact list** to Fire units. Tick **Private calls from this list** to allow private calls to
those radios. (The radio still shows names from every contact; using the channel's list for private calls comes in a
later firmware update.)

Nothing here changes how the radio reads your contacts: a codeplug made before this works as it did, with every
talkgroup and contact shown as a single until you put it in a group.

## Example: your first codeplug

You want your local FM repeater and a DMR repeater with two talkgroups, in one zone called "Home".

1. **Mode/Channel**: add a system "Ham FM", protocol **Analog**. Add a channel to it for the FM repeater
   ([FM page](03-fm.md)).
2. Add a system "Club DMR", protocol **DMR Tier I (direct) / Tier II (repeater)**. Add one channel per talkgroup ([DMR page](04-dmr.md)).
3. **Zone**: add a zone "Home". Add the three channels.
4. Check **Problems**. It should be empty.
5. **Write**.

On the radio, turn the knob: you will see the three channels in that order.

## Good habits

- **Save to a file** before you write, and keep old copies. Undo works in the editor, but a file is your real backup.
- **Read first** if you programmed anything on the radio itself. Otherwise writing replaces it.
- **Name things clearly.** The radio shows names, not numbers. "Fire Disp" is easier than "CH 14".
- **Check Problems every time.** A red problem usually means the radio would do something you don't expect.

## Settings on the radio vs. in the CPS

Some settings can be set both on the radio and in the CPS. They follow one of two rules:

| Settings | Rule |
|---|---|
| **Audio** (mic sensitivity, mic gain, EQ, receive sensitivity) and **Bright / Dark mode** | A change you make on the radio stays. The radio takes the CPS value only when you write a **different** value than last time |
| **PTT when locked**, **Up/Down on Home**, **Auto lock** | If the CPS has a value, the radio takes it every time the codeplug loads: each write and each power-up. To control one from the radio's menu instead, set it to **Not set** in the CPS |

**Not set** in the CPS always means "leave the radio's own setting alone". The screen style, simple mode and night
mode colors are set in the CPS only.
