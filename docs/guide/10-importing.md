<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->

# 10. Importing: the EZ Importer

[Guide home](README.md) · Back: [Audio](09-audio.md) · Next: [Troubleshooting](11-troubleshooting.md)

Typing in a whole county by hand takes hours. The CPS can build channels, zones, talkgroups and even a P25, DMR
Tier III or Capacity Plus trunked system from a page you copy off RadioReference.com.

Click **EZ Importer…** on the **Mode/Channel**, **Zone**, **Talkgroups** or **Contacts** tab. It takes a RadioReference
page or CSV, or your own spreadsheet (see [Your own spreadsheet](#your-own-spreadsheet)).

## Frequencies (a county or agency page)

1. Open the county or agency page on RadioReference.
2. Select a table with the mouse, or the whole page (**Ctrl+A**), and copy it (**Ctrl+C**).
3. In the CPS, click **EZ Importer…** and paste (**Ctrl+V**).
4. Check the preview. Each heading on the page (like "Fire Dispatch") becomes a zone.
5. Click **Import**.

What comes in:

| On RadioReference | In the CPS |
|---|---|
| Frequency / Input | RX and TX frequency. No input means simplex |
| Tone like `114.8 PL` or `023 DPL` | FM tone |
| `NAC 293` | A P25 channel |
| `CC 1` | A DMR channel |
| `RAN 5` | An NXDN channel |
| FM, FMN, DMR, P25, NXDN48, NXDN96 | The mode and bandwidth |
| `DMR Tier I`, `DMR Tier 1`, `DMR Tier I (direct)`, `DMR Conventional Tier I` | A **DMR Tier I (direct)** channel: TX is on RX, Force Direct Mode is on |
| `DMR Tier II`, `DMR Tier 2`, `DMR Tier II (repeater)`, `DMR Conventional Tier II` | A **DMR Tier II (repeater)** channel when the row has an Input frequency |
| `DMR Conventional`, `MOTOTRBO` | A conventional DMR channel: a split Input makes Tier II (repeater), no Input makes Tier I (direct) |
| AM, and modes this radio can't use | Skipped and counted |

A DMR row with no Input frequency is simplex, so it becomes **DMR Tier I (direct)**. A DMR repeater row (Input different
from Frequency, and no Tier I label) becomes **DMR Tier II (repeater)**. RadioReference's frequency tables have no Timeslot
column, so the importer sets a repeater channel's Timeslot to **Auto**: the radio learns the slot from the first call it
hears. Direct channels keep their fixed slot. The import does not change contacts, RX group lists or scan settings.

**Transmit:** a channel can transmit only if RadioReference tags it **Ham** and both frequencies are in a ham band (not
420-430 MHz). Everything else comes in **receive only**.

You can also open a **CSV file** downloaded from RadioReference.

## A P25 trunked system

1. Open the trunked system's page on RadioReference.
2. Press **Ctrl+A** then **Ctrl+C** to copy the **whole page**.
3. In the CPS, click **EZ Importer…** and paste.
4. The preview shows the system name, WACN, System ID, the sites and control channels, the talkgroups, and warnings
   (Phase II talkgroups, encrypted ones).
5. Click **Import**.

The CPS makes:

- a **P25 Trunked** system, **listen only**;
- its **sites** and **control channels** (the frequencies marked CTRL on the page);
- a **contact** for each talkgroup, tied to this system;
- a **receive-only channel** for each talkgroup, in a zone per category ("Law Enforcement", "Fire"...).

Import the same system again later and it is **updated**, not doubled: new talkgroups are added, and the ones you
already have are left alone.

**Phase II.** The radio hears both Phase 1 (FDMA) and Phase II (TDMA) calls. A **D** talkgroup is Phase 1 and a **T**
talkgroup is Phase II; both come in, receive only. The radio can't talk on Phase II.

**Skip encrypted talkgroups** is on by default. You can't hear them anyway.

## A DMR Tier III trunked system

1. Open the DMR system's page on RadioReference (System Type **DMR Tier 3** or **DMR Tier 3 Capacity Max**).
2. **Ctrl+A**, **Ctrl+C**, then paste it in the **EZ Importer** and click **Import**.

It makes a **DMR Trunked** system, listen only, with its sites' control channels and a receive-only channel per talkgroup.
RadioReference's system page doesn't say the network's ID, the sites' color codes or their channel numbers, so the
system is set to **Learn the system from the air**: the radio takes the first site it hears and learns the channel
numbers from it. That is what a scanner does; it stays listen only.

A page whose type is **DMR Tier 3 Capacity Max** makes a **Capacity Max (beta)** system. It reuses the Tier III follower
for standard control and grants, ignores Motorola FID 0x10 control messages, and is always listen only. A real
on-air capture is still needed to prove Capacity Max registration and any vendor messages.

RadioReference's DMR **Connect Plus** systems (beta, receive only) import as their own kind 7/type 7 system: multiple
site cards become programmed sites, LCN/Ctrl rows become each site's LCN table, `T` talkgroups become 24-bit
talkgroup channels and `T Enc` rows are skipped by default. The radio hunts the control channels, follows calls and
skips encrypted calls (shown as encrypted), and never transmits. Field layouts follow public protocol notes and need a
real capture to confirm. Hytera **XPT** is still refused as a trunked system; the CPS can bring its sites' frequencies
in as plain DMR channels.

## A DMR Capacity Plus site

1. Open the system's page on RadioReference (System Type **DMR Capacity Plus** or **Linked Capacity Plus**).
2. **Ctrl+A**, **Ctrl+C**, then paste it in the **EZ Importer** and click **Import**.

It makes a **Capacity Plus** system, listen only: the site's frequencies become its repeaters, taken in pairs (the first
frequency a repeater's receive side, the next its transmit side), and one receive-only channel per talkgroup. The radio
finds the site's rest channel, moves with it and plays the calls of the talkgroups it was given. On a Linked Capacity
Plus page with several sites, the sites become an explicit site list in the system: the radio roams only to listed
neighbour sites named by the site's neighbour report. It never registers, affiliates or transmits, so the site does
not know it is there.

RadioReference's site table doesn't say the repeaters' color codes, so the system accepts any of them. Capacity Plus
talkgroups are 8 bits wide: a talkgroup numbered above 255 can't be followed, and the **Problems** tab says so instead
of keeping the wrong group. A zone holds at most 64 talk groups and 100 channels in all: a big category is split into
more zones ("Name", "Name 2", ...), and the import says how many talk groups were split off.

## Talkgroups only

On the **Talkgroups** tab, **EZ Importer…** takes a talkgroup table. Pick which trunked system they belong to (or
**Contacts only (conventional)**). Turn off **Also make a receive-only channel for each talkgroup** if you only want
the names.

## Your own spreadsheet

Make the sheet in Excel with these column names in the first row, then save it as **CSV** or copy the cells, and open
or paste it in the **EZ Importer**.

| Column | What goes in it |
|---|---|
| Name | The channel name (16 characters) |
| Mode | FM or DMR (DMR Tier I and Tier II are the same conventional DMR engine) |
| RX Frequency, TX Frequency | In MHz. TX the same as RX for simplex |
| Color Code, Timeslot | DMR |
| Talkgroup | The DMR talkgroup number. The contact is made if you don't have it |
| TX Contact | The talkgroup's name (optional) |
| RX Tone, TX Tone | FM: `114.8`, or `D023N` for DPL |
| Zone | The zone the channel goes in |
| RX Only | **No** for channels you are licensed to transmit on. Without this column everything is receive only |

A contacts sheet takes **Name**, **ID** and **Call Type** (Group or Private). Nothing you already have is replaced:
the rows are added.

## Size limits

The radio holds 1024 channels, 1024 contacts and 68 zones, and trunked sites and talkgroups share an 8 KB settings area (about 500 talkgroups).
A very large system may not fit whole. The preview warns you first. The import never fails: it leaves out the last
talkgroups and tells you how many.

## After an import

- Look through the new zones and delete what you don't need.
- Check the **Problems** tab.
- **Write** to the radio.
- Undo removes the whole import in one step if you don't like it.
