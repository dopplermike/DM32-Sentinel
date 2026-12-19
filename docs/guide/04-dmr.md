<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->

# 4. DMR

[Guide home](README.md) · Back: [FM](03-fm.md) · Next: [P25](05-p25.md)

DMR is where most people get stuck, because every brand handles **who you hear** a little differently. Read the
"Who you hear" section even if you have used DMR before.

## The words

| Word | What it means |
|---|---|
| **Color code (CC)** | 0 to 15. Like a PL tone for DMR. Your channel must match the repeater's |
| **Timeslot (TS)** | 1 or 2. A DMR repeater carries two conversations at once, one on each slot |
| **Talkgroup (TG)** | A "room" on the network. TG 91, TG 3100, TG 9 and so on |
| **TX contact** | The talkgroup (or person) this channel talks to when you press PTT. The CPS calls it **Selcall on PTT (TX contact)** |
| **RX group list** | Extra talkgroups this channel listens to. **Group ID scan** (on the channel) hears every group instead |
| **DMR ID** | Your radio's ID number from RadioID.net. Set it on the Radio tab |

## Tier I (direct) and Tier II (repeater)

The CPS uses the same conventional DMR engine for both, and shows which one a channel is:

- **DMR Tier I (direct)**: RX and TX are the same frequency (simplex), or **Force Direct Mode** is on. Radios talk to each other with no repeater.
- **DMR Tier II (repeater)**: RX and TX are different frequencies and **Force Direct Mode** is off. The radio transmits to a repeater.

The Codeplug Editor shows the tier in the channel dialog, the channel table and the system channel list. In **Mode/Channel** the system protocol is **DMR Tier I (direct) / Tier II (repeater)**. Changing the frequencies or **Force Direct Mode** changes the tier name at once; the codeplug stores the same DMR channel fields as before.

## Who you hear

This is the most important part of this page.

A DMR channel **plays** a call when any of these is true:

1. The call is on the channel's **TX contact** talkgroup.
2. The call's talkgroup is in the channel's **RX group list**, or the channel has **Group ID scan** on (then every group on the frequency plays and the list isn't used).
3. The call is an **all call**.
4. The call is a **private call to your DMR ID**.
5. The call is a **reply** to you, during the reply window after you talk.
6. **Digital monitor** is on (then you hear everything on the frequency).

Anything else shows on the screen as **"Other TG: not played"**, and the channel counts as busy.

**There is no extra "enable" step.** On some Motorola and other commercial radios you must turn on a setting before a channel
hears its own talkgroup. On RadioWorks, setting the TX contact is enough: the channel always hears the talkgroup it
talks to.

**Timeslots:** on a repeater channel, the radio hears only the channel's own timeslot. Digital monitor hears both.

## Who you talk to

When you press PTT, the radio sends to the first of these that applies:

1. The talkgroup or person you picked in a list, for that one transmission.
2. The **reply target**, while the reply window runs (10 seconds by default).
3. A **talk target** you picked for now (hold **#**).
4. The channel's **TX contact**.

Home shows where PTT will go after **PTT→**.

## Example: a club repeater with two talkgroups

Your club repeater is 443.450 MHz, +5 MHz, color code 1. Statewide is TG 3100 on slot 1. Local is TG 9 on slot 2.

1. **Contacts**: add `Statewide`, group, ID `3100`, mode DMR. Add `Local`, group, ID `9`, mode DMR.
2. **Mode/Channel**: system "Club DMR", protocol **DMR Tier I (direct) / Tier II (repeater)**.
3. Add channel `CLUB 3100`: RX `443.450`, TX `448.450`, CC `1`, TS `1`, TX contact `Statewide`.
4. Add channel `CLUB LOCAL`: same frequencies, CC `1`, TS `2`, TX contact `Local`.
5. Put both in a zone and write.

Now `CLUB 3100` hears and talks on TG 3100. `CLUB LOCAL` hears and talks on TG 9.

## Example: five talkgroups on one frequency

You have five talkgroups that all use 452.525 MHz, and you want to **hear all five** no matter which channel you are
on.

1. Make one channel per talkgroup, each with its own TX contact. Same frequency, same color code and slot.
2. On each of the five channels, tick **Group ID scan (hear every group)** in its dialog. The channel's **RX Group
   List** picker grays out: it hears every group anyway, so there is no list to choose. (A list of the five works too,
   if you'd rather hear only those.)
3. Write.

Now every one of the five channels hears all five talkgroups, with no MONITOR key needed. When you press PTT, you talk
on the channel's own talkgroup. If you just heard someone on another of the five, PTT answers them during the reply
window.

> Without Group ID scan or an RX group list, each channel hears only its own talkgroup. That is the most common reason
> for "I can't hear the other talkgroups".

## Digital monitor

**Digital monitor** plays every call on the frequency: any talkgroup, both slots, any color code. Use it to find out
what is on a frequency.

- Short-press **Monitor** (SK1) on a DMR channel. Press again to turn it off.
- Or press **\***, **5**.
- To have it on every time you pick a DMR channel: **Settings > Talk & listen > Monitor by default**.

## Auto timeslot

Don't know which timeslot a repeater's talkgroup is on? Set the channel's **Timeslot** to **Auto** in the Codeplug
Editor (Channels).

- The radio plays the channel's talkgroups on either slot.
- When a call ends, the radio remembers its slot, and PTT talks on that slot from then on. It keeps it after power off.
- Read the radio back: the Timeslot column shows what it learned, such as **Auto (TS2)**. Export Channels to CSV to
  keep the list.
- Pick 1 or 2 to fix the slot again.
- The EZ Importer sets Auto on the DMR repeater channels of a RadioReference table or spreadsheet that has no timeslot column. Direct DMR Tier I channels keep their fixed slot.

Digital monitor calls don't teach it anything. It learns from a repeater; in direct mode the radio can't tell the slot.

## Handy DMR features

| Feature | How |
|---|---|
| **Pick who to talk to** | Hold **#**. Choose a talkgroup, a contact, or type a number |
| **Change slot or color code for now** | **\***, **2** (slot) or **\***, **3** (color code). Hold **OK** to save it to the channel |
| **Recent calls** | **OK**, **3**: the last 12 stations heard and calls made. Select one to call back |
| **Names for IDs** | Load the **DMR ID Database** in the CPS. The radio then shows callsigns and names, not just numbers |
| **Talker alias** | The radio shows the name the other radio sends. Settings > Talk & listen > Show talker alias |
| **Text messages** | **OK**, **2** (Messages) to read them. A banner shows when one arrives; press **#** while it is up to open it |
| **Simple mode talkgroup names** | Radio tab, **Talkgroup display**: number and name, number only, or name only |

## DMR trunking

RadioWorks can follow two kinds of trunked system, and both are made in **Mode/Channel**:

* **ETSI Tier III** systems, as protocol **DMR Trunked (Tier III)**. Motorola **Capacity Max** is included as a
  **beta** system: it uses the Tier III follower, listens only, and ignores Motorola's own FID 0x10 control messages
  until a real capture proves them.
* **Capacity Plus** and **Linked Capacity Plus** sites, as a system of their own kind. Paste a RadioReference page for
the site into **Imports** and it becomes that system, with the site's repeaters and its talkgroups.

A Capacity Plus site is **listened** to, not used: the radio finds the site's rest channel, moves with it, plays the
calls of the talkgroups you gave it, and never registers, affiliates or transmits, so the site does not know the radio
is there. On a Linked Capacity Plus system with an explicit site list, the radio moves to a listed neighbour site when
its rest channel is lost or weak and the neighbour report names one. Capacity Plus talkgroups are 8 bits wide, so an
address above 255 cannot be followed; the CPS says so on the **Problems** tab rather than quietly keeping the wrong
group.

Connect Plus has its own receive-only beta mode: paste its RadioReference page (multiple site cards, LCN/Ctrl rows,
`T` and `T Enc` talkgroups) and the radio hunts its control channels, follows calls and skips encrypted ones (shown as
encrypted). It never transmits. Field layouts need a real capture to confirm. Hytera XPT is not followed. One-step
import for DMR Tier III systems is the next goal on
[Ko-fi](https://ko-fi.com/w2wfp).

## FRS and GMRS are FM only

FRS and GMRS channels (462.550 to 462.725 MHz and 467.550 to 467.725 MHz) transmit in FM only. The radio refuses
PTT on a DMR, P25 or NXDN channel or VFO there and shows **FRS/GMRS: FM only**. The CPS won't write such a channel
until you set its mode to FM or make it RX only.

## DMR checklist when you can't hear a repeater

1. Frequency, offset and **color code** match the repeater.
2. The channel's **timeslot** is right for that talkgroup.
3. The talkgroup is the channel's **TX contact** or in its **RX group list**.
4. Your **DMR ID** is set on the Radio tab (some repeaters ignore radios without one).
5. Try **Digital monitor**: if you hear it now, the problem is the talkgroup or slot, not the radio.
