<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->

# RadioWorks User Guide

This guide shows you how to set up and use **RadioWorks Firmware** on a Baofeng DM-32UV or DM-36. It explains every feature in
plain words, with examples you can copy.

You do not need to know how firmware works. If you can program a repeater into a radio, you can do everything here.

## Start here

1. [Getting started](01-getting-started.md): install the program, put RadioWorks on your radio, and make a backup.
2. [How the programming software is laid out](02-codeplug-basics.md): systems, channels, zones and contacts, and why
   they are set up the way commercial radios are.
3. Pick your mode and follow its page:
   - [FM](03-fm.md): analog repeaters and simplex
   - [DMR](04-dmr.md): talkgroups, and the part most people get wrong: **who you hear**
   - [P25](05-p25.md): conventional channels and trunked systems
   - [NXDN](06-nxdn.md): NXDN radios and repeaters

## Using the radio

- [Scanning](07-scanning.md): zone scan, scan lists, priority channels, and trunked talkgroup scan
- [Screens, keys and buttons](08-screens-and-keys.md): the three screen styles, simple mode, night mode, and setting up
  the side keys
- [Audio](09-audio.md): mic sensitivity, mic gain, EQ styles and receive sensitivity
- [Importing: the EZ Importer](10-importing.md): build channels, talkgroups and trunked systems from RadioReference or your own spreadsheet

## When something is wrong

- [Troubleshooting](11-troubleshooting.md): "I don't hear X", "they can't hear me", and other common problems
- [Quick reference](quick-reference.md): one printable page of keys, screens and fixes

## Words used in this guide

| Word | What it means |
|---|---|
| **Codeplug** | Everything you program into the radio: channels, zones, contacts and settings |
| **CPS** | The programming software. RadioWorks has its own, for Windows or in a browser |
| **Write** | Send the codeplug from the computer to the radio |
| **Read** | Copy the codeplug from the radio to the computer |
| **System** | A group of channels that share one mode, like "Club DMR" or "County P25" |
| **Channel** | One frequency set up one way: its mode, tones or codes, and who it talks to |
| **Zone** | A list of channels you switch between with the channel knob |
| **Talkgroup (TG)** | A digital "room". Everyone on the same talkgroup hears each other |
| **Contact** | A name for a talkgroup or radio ID, so the screen shows "Fire Dispatch" instead of "1201" |

## More help

- The full technical manual is in [docs/user](../user/README.md). It covers every setting, for all radios
  RadioFoundry supports.
- Found a problem? [Open an issue](https://github.com/w2wfp/radioworks/issues/new/choose). Say what you did, what you
  expected, and what happened. A photo of the screen helps a lot.
- RadioWorks is free. If it helps you, you can support it on [Ko-fi](https://ko-fi.com/w2wfp).
