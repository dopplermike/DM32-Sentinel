<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->

# Codeplug settings area

A key-value area inside the open-firmware codeplug image ([open-firmware-cps.md](open-firmware-cps.md) 7) for settings
the open-firmware layout has no field for. A new setting gets a key, not a place in the layout. Firmware and tools
that don't know a key keep it. Firmware and tools that don't know the area don't see it.

Code: `core/codeplug/codeplug_kv.c` (the area), `core/codeplug/codeplug_keys.c` (tables of keyed settings),
`desktop/cps/static/js/codeplug/kv.js` (Codeplug Editor).

## 1. Where

| | |
|---|---|
| EEPROM image | 0xE000-0xEFFF: one 4 KB sector, the erase unit (`STORAGE_SECTOR`); its continuation at 0xF000-0xFFFF (2.4) |
| On the wire | as the EEPROM image ([open-firmware-cps.md](open-firmware-cps.md) 7.1): the same address on the STM32 mapping |

Why there:

- The firmware reads nothing in the EEPROM image past the zone table (it ends at 0xAEF0).
- qdmr and the Codeplug Editor transfer the EEPROM image up to 0xB000 and keep the bytes they don't decode. qdmr never
  reads or writes the area.
- Room on both sides. The open-firmware layout, if it grows, grows up from the zone table: 0xB000-0xDFFF (12 KB) is
  left for that, so the area isn't the first thing a longer zone table meets. 0xF000-0xFFFF is the area's
  continuation (2.4).
- The settings store, the journal, the calibration and the native area are elsewhere on every board.
- Factory reset doesn't touch the open-firmware image, so it keeps the area too.
- One sector: an edit is one journaled sector rewrite ([settings-store.md](settings-store.md) 4). A power cut leaves
  the old area or the new one, never a mix.

The area sits at a fixed address and starts with a magic. Nothing else points to it. A pointer would be a second
thing a foreign write can wipe apart from the data.

## 2. Format

All values are little endian.

### 2.1 Header (16 bytes)

| Offset | Size | Field |
|---|---|---|
| 0 | 4 | Magic: the bytes `52 46 4B 56` ("RFKV") |
| 4 | 1 | Version: 1 |
| 5 | 1 | Header length: 16. Entries start here, so a later version can add header fields that older readers skip |
| 6 | 2 | Data length: the bytes of entries after the header, at most 4096 minus the header length |
| 8 | 4 | CRC-32 of the entries (IEEE 802.3, reflected, as `storage_crc32`) |
| 12 | 4 | The continuation's offset in the EEPROM image (2.4), 0 = none. Not in the CRC; a reader before 1.9.10 ignores it |

The version changes only if the entry framing changes so that a version 1 reader would misread it. A reader that
finds a later version reads the area as empty and refuses to write it, so it never destroys a newer area. Version 0
was never written: it is an invalid area (2.3), not a newer one. The
cost falls on older firmware: it loses every key at once and runs on its own settings. So a version change is the last
resort. Everything else grows without one: the header through its length field, a value by appending fields (4),
the area by its continuation (2.4).

### 2.2 Entries

Packed one after another, from the header's end to the data length:

| Size | Field |
|---|---|
| 2 | Key: 0x0001-0x7FFF are assigned in section 3, 0x8000-0xFFFE are for development and never in a release. 0x0000 and 0xFFFF are not keys |
| 2 | Value length in bytes |
| n | Value |

### 2.3 Validity

The area is valid when the magic matches, the version is 1, the header length is at least 16, the header and data
fit in the sector, every entry fits inside the data length and the CRC matches. Anything else (erased flash, another
tool's bytes, a write cut short outside the journal) reads as an empty area. No key is present then.

| State | What is there | Read | Written |
|---|---|---|---|
| valid | as above | its keys | yes |
| empty | an erased sector | no key | yes: a new area |
| bad | anything else, version 0 included | no key | yes: a new area, the old bytes dropped |
| newer | our magic and a version above 1 | no key | never, by the radio or a tool (6) |

### 2.4 Continuation (W2WFP 1.9.10)

When 4 KB isn't enough, the header bytes 12-15 name a continuation: another sector with the same header and entry
format, holding more entries. The bytes give the continuation's offset in the EEPROM image (u32, a multiple of 4096;
0 = none), not a fixed address. This version reads and writes one continuation, at 0xF000; a link to anything else
is kept as found and not followed. A continuation's own bytes 12-15 are 0. They are not in the CRC (2.1: the CRC
covers the entries), so the link is set without touching them.

| Rule | |
|---|---|
| Valid | the area is valid, names 0xF000, and that sector is valid by 2.3. Otherwise there is no continuation |
| Read | a key's entry in the area counts before one in the continuation |
| Write (editor) | each entry goes to the area while it fits there, the rest to the continuation (`kv.js` `encodeSectors`). A result that fits in the area alone drops the link and erases the continuation |
| Write (firmware) | a key only the continuation holds is set there; any other set goes to the area, and one that doesn't fit there goes to the continuation, removed from the area. A remove reaches both. The continuation is written first and the area after it, so a power cut between leaves the area's old entry in force |
| Full | both sectors full: the write is refused, nothing written |
| Transfers | the editor reads and writes 0xE000-0xFFFF. A raw write keeps a newer continuation, and a valid one against bytes that are no area; an erased sector is taken (6) |

A reader of only the area (firmware or editor before 1.9.10) sees its keys and none of the continuation's: those read
as absent, and the radio keeps its own values (4). A channel tag absent that way leaves its channel the safe stand-in
(channel-modes.md 2.3).

## 3. Keys

| Key | Name | Type | Value | Radio's own copy | Requires |
|---|---|---|---|---|---|
| 0x0001 | ARS server | id | The presence server's DMR ID for ARS registration ([dmr-data.md](dmr-data.md) 6); 0 = ARS off | `ds_ars_server` | ARS in the build (`CONFIG_DMR_ARS`) |
| 0x0002 | IP gateway | id | The DMR ID of the radio that takes the host's off-net IP packets ([usb-network.md](usb-network.md) 3.1); 0 = none | `ds_ip_gateway` | IP gateway in the build (`CONFIG_DMR_IP_GATEWAY`) |
| 0x0003 | Call end tone | bool | Off silences the tone when a DMR call heard ends (Settings > Sound) | `sound_flags` bit 4 | DMR and tones in the build (`CONFIG_DMR`, `CONFIG_BEEP`) |
| 0x0004 | TOT warning tone | bool | Off silences the tone before the transmit time-out | `sound_flags` bit 5 | Tones in the build (`CONFIG_BEEP`) |
| 0x0005 | Battery tone | bool | Off silences the low and critical battery tones | `sound_flags` bit 6 | Tones in the build (`CONFIG_BEEP`) |
| 0x0006 | TX denied tone | bool | Off silences the tone when PTT is refused or the time-out cuts a transmission | `sound_flags` bit 7 | Tones in the build (`CONFIG_BEEP`) |
| 0x0007 | Start tone | record | The signaling tone of a transmission's start: outputs and chain (3.3) | `sig_dmr[0]`, `sig_fm[0]`, `sig_hz[0]`, `sig_ms[0]` | Signaling tones in the build (`CONFIG_SIG_TONES`) |
| 0x0008 | End tone | record | The same for a transmission's end | `sig_dmr[1]`, `sig_fm[1]`, `sig_hz[1]`, `sig_ms[1]` | `CONFIG_SIG_TONES` |
| 0x0009 | Idle tone | record | The same for a reception's end (no on-air output) | `sig_dmr[2]`, `sig_fm[2]`, `sig_hz[2]`, `sig_ms[2]` | `CONFIG_SIG_TONES` |
| 0x8001 | PTT hold delay | uint | W2WFP build: PTT held this many ms (0-3000) before the radio keys; the "talk now" beep, then the key. Let go sooner and nothing is sent ([w2wfp.md](w2wfp.md) 2) | none: a W2WFP codeplug setting | the W2WFP build |
| 0x8002 | Up/Down on Home | enum | W2WFP build: what Up and Down change on Home: 0 channel, 1 zone, 2 talk target; taken when a codeplug is written ([w2wfp.md](w2wfp.md) 3) | `updown_home` bits 0-1 | the W2WFP build |
| 0x8003 | Auto lock | uint | W2WFP build: lock the keys after this many seconds without a key press, 0 = never (0-3600) ([w2wfp.md](w2wfp.md) 3) | `auto_lock_s` | the W2WFP build |
| 0x8004 | Home layout | enum | W2WFP build: 0 standard, 1 simple (the zone and the channel's name large; no talk line or chips) ([w2wfp.md](w2wfp.md) 4) | none: a W2WFP codeplug setting, kept in RAM | the W2WFP build |
| 0x8005 | Start screen | enum | W2WFP build: 0 the W2WFP RadioWorks logo (RadioFoundry's on a build without it), 1 the owner's (the boot text large, no logo), 2 RadioFoundry's, read at start ([w2wfp.md](w2wfp.md) 5) | none: a W2WFP codeplug setting | the W2WFP build |
| 0x8006 | Hide talkgroup | string | W2WFP build: a bitmap, bit n - 1 (byte (n - 1) / 8, bit (n - 1) % 8) set: channel n hides the talkgroup in simple mode's call area; up to 128 bytes, missing bytes clear ([w2wfp.md](w2wfp.md) 4) | none: codeplug data | the W2WFP build |
| 0x8007 | Talkgroup display | enum | W2WFP build: simple mode's talkgroups, 0 the number and the name, 1 the number, 2 the name (the number when it has none) ([w2wfp.md](w2wfp.md) 4) | none: a W2WFP codeplug setting, kept in RAM | the W2WFP build |
| 0x8008 | KPG systems | string | W2WFP build, the editor's only: its KPG-style systems, per system the protocol, shared squelch and TOT, and name ([w2wfp.md](w2wfp.md) 7) | none: editor data | the W2WFP editor |
| 0x8009 | KPG personalities | string | W2WFP build, the editor's only: byte n - 1 is channel n's system + 1, 0 none ([w2wfp.md](w2wfp.md) 7) | none: editor data | the W2WFP editor |
| 0x800A | KPG linked copies | string | W2WFP build, the editor's only: per zone entry that is a linked copy of a personality, the copy's and the personality's channel numbers, u16 each ([w2wfp.md](w2wfp.md) 7) | none: editor data | the W2WFP editor |
| 0x800B | KPG Group ID Scan | string | W2WFP build, the editor's only, retired in v1.6.0 (the editor keeps it as read and no longer offers it or puts it on channels: Group ID scan is the channel's own, flag2 bit 0 of its record): byte i is system i's RX group list number, 0 for each channel's own ([w2wfp.md](w2wfp.md) 9) | none: editor data | the W2WFP editor |
| 0x800C | NXDN FM path | enum | W2WFP build, retired in update 19 (the editor deletes it): NXDN 4800 transmit through the FM path (shaped PCM) instead of the 4FSK modem; bit 0 on, bit 1 inverted, bit 2 the modem's FM filters off; 0-7 ([w2wfp.md](w2wfp.md) 14) | 0: the 4FSK path | the W2WFP build |
| 0x800D | NXDN FM path level | uint | W2WFP build: the PCM of an outer symbol through the FM path, 0-8000; 0 = the build's default ([w2wfp.md](w2wfp.md) 14) | 0 | the W2WFP build |
| 0x800E | KPG analog bandwidth | string | W2WFP build, the editor's only: byte i is system i's analog bandwidth for its FM channels, 0 each channel's own, 1 Narrow (12.5 kHz), 2 Wide (25 kHz) ([w2wfp.md](w2wfp.md) 15) | none: editor data | the W2WFP editor |
| 0x800F | PTT when locked | enum | W2WFP build: 0 PTT is locked with the keys, 1 PTT still talks while they are locked; taken when a codeplug is written ([w2wfp.md](w2wfp.md) 15) | `ui_flags` SETTINGS_UI_PTT_LOCKED | the W2WFP build |
| 0x8010 | Night mode color | enum | W2WFP build: night mode's hue, 0 red, 1 green ([w2wfp.md](w2wfp.md) 15) | 0: red | the W2WFP build |
| 0x8011 | Night mode brightness | uint | W2WFP build: the backlight percent in night mode, 1-100 ([w2wfp.md](w2wfp.md) 15) | 20 | the W2WFP build |
| 0x8012 | Scan lists | string list | W2WFP build: 0x8012-0x8021, scan list n's header (entries, priority channels, revert channel, dwell, dropout, the two look-back times, name length), its name and its channels, u16 each ([w2wfp.md](w2wfp.md) 18.2) | none: codeplug data | the W2WFP build |
| 0x8023 | Scan resume after transmit | uint | W2WFP build: a zone scan PTT paused resumes this many seconds after the last transmission or reception, 0-60; 0 = PTT ends the scan ([w2wfp.md](w2wfp.md) 19) | 5 | the W2WFP build |
| 0x8024 | Scan display | enum | W2WFP build: 0 static (Home keeps the start channel while the scan searches), 1 each channel ([w2wfp.md](w2wfp.md) 19) | 0 | the W2WFP build |
| 0x8025 | Contact modes | string | W2WFP build: two bits per contact (contact n at bits 2(n-1)): 0 any, 1 DMR, 2 NXDN, 3 P25 ([w2wfp.md](w2wfp.md) 20) | none: every contact any | the W2WFP build |
| 0x8026 | NXDN alias | string | W2WFP build: the alias sent with clear NXDN calls in the Kenwood format, printable ASCII, up to 14 characters ([w2wfp.md](w2wfp.md) 23) | none: no alias | the W2WFP build |
| 0x8027 | NXDN talk confirmation | enum | W2WFP build: 0 off, else on (2, formerly screen and tone, is on), when a repeater releases our call with our unit ID: the green LED, and the screen outside simple mode ([w2wfp.md](w2wfp.md) 24, 31) | on | the W2WFP build |
| 0x8028 | Contact systems | string | W2WFP build: byte n-1 is contact n's trunked system (its number, 1-255), 0 none: such a contact names only that system's calls ([w2wfp.md](w2wfp.md) 28) | none: every contact names conventional calls | the W2WFP build |
| 0x8029 | Display style | enum | W2WFP build: Home's style, 0 Standard, 1 Tactical, 2 Modern ([w2wfp.md](w2wfp.md) 30) | Standard | the W2WFP build |
| 0x802A | Mode | enum | W2WFP build: 0 Bright mode (the light theme), 1 Dark mode; taken when it changes from the value last seen ([w2wfp.md](w2wfp.md) 30) | the radio's theme | the W2WFP build |
| 0x802B | Clock offset | int | W2WFP build: the clock's hours from UTC, -12..14 ([w2wfp.md](w2wfp.md) 30) | 0 (UTC) | the W2WFP build |
| 0x802C | Home extras | enum | W2WFP build: bit 0 Modern's last caller, bit 1 its protocol line, bit 2 Tactical simple mode's last caller, bit 3 the clock in UTC, shown with Z, bit 4 US / Canada daylight saving, bit 5 European summer time ([w2wfp.md](w2wfp.md) 30, 38, 42) | none | the W2WFP build |
| 0x802D | Mic sensitivity | enum | W2WFP build: 0 Medium, 1 Low (-6 dB), 2 High (+6 dB), added to Mic gain; taken when it changes from the value last seen ([w2wfp.md](w2wfp.md) 36) | the radio's own | the W2WFP build |
| 0x802E | Mic gain | uint | W2WFP build: 0-10, 2 dB a step, 5 the board's level (`settings_t.mic_gain`); taken as 0x802D | the radio's own | the W2WFP build |
| 0x802F | Receive sensitivity | enum | W2WFP build: 0 Normal, 1 Medium, 2 Low, 3 Local: the weakest signal that opens the speaker; taken as 0x802D ([w2wfp.md](w2wfp.md) 36) | the radio's own | the W2WFP build |
| 0x8030 | Speaker EQ | enum | W2WFP build: the EQ style of DMR, P25 and NXDN receive audio, 0 Flat, 1 Clear voice, 2 Bright, 3 Bass boost, 4 Warm, 5 Low cut; taken as 0x802D | the radio's own | the W2WFP build |
| 0x8031 | Mic EQ | enum | W2WFP build: the same styles on DMR, P25 and NXDN transmit audio; taken as 0x802D | the radio's own | the W2WFP build |
| 0x8034 | Contact folders | string | W2WFP build: the Talkgroups and Contacts tabs' folders: a count, then per folder flags (bit 0 radios, else talkgroups; bits 1-2 the mode as 0x8025; bits 3-4 unused, written 0), its trunked system's number, the name's length and UTF-8 bytes ([w2wfp.md](w2wfp.md) 37); the radio doesn't read it | none | the W2WFP build |
| 0x8035 | Contact folder | string | W2WFP build: byte n-1 is contact n's folder + 1, 0 none (w2wfp.md 37); the radio doesn't read it | none | the W2WFP build |
| 0x8036 | Contact zone | string | W2WFP build: byte n-1 is radio contact n's zone + 1, 0 none (w2wfp.md 37); the radio doesn't read it | none | the W2WFP build |
| 0x8037 | Channel contact list | string | W2WFP build: byte n-1 is channel n's contact list (a radios folder + 1) in bits 0-6, bit 7 private calls from it (w2wfp.md 37.3); the radio doesn't read it yet | none | the W2WFP build |
| 0x8038 | Contact colors | string | W2WFP build: 4 bytes per colored contact, up to 32: its ID (u24, little endian), then bit 7 set for a talkgroup, bits 0-3 the color (1-15; [w2wfp.md](w2wfp.md) 38) | none: Modern's RX banner in its own amber | the W2WFP build |
| 0x8039 | Auto timeslot | string | W2WFP build: two bits per channel (channel n at bits 2(n-1)): 0 as programmed, 1 Auto, 2 Auto on TS1, 3 Auto on TS2; the radio writes 2 or 3 when a call shows the slot ([w2wfp.md](w2wfp.md) 39) | none: every channel as programmed | the W2WFP build |
| 0x803A | Folder systems | string | W2WFP build: per folder in order, a count, then the Mode/Channel systems it serves (index + 1): a channel's TX Contact list offers the groups of its system ([w2wfp.md](w2wfp.md) 37.4); the radio doesn't read it | none | the W2WFP build |
| 0x803B | Radio zones | string | W2WFP build: per radio contact, its number (u16 LE), a count, then its zones (index + 1); 0x8036 keeps the first ([w2wfp.md](w2wfp.md) 37.5); the radio doesn't read it | none | the W2WFP build |
| 0x8022 | Zone scan lists | string | W2WFP build: byte i is zone i's scan list + 1, 0 for a zone that scans its own channels ([w2wfp.md](w2wfp.md) 18.2) | none: codeplug data | the W2WFP build |
| 0x0100 | Systems | record list | 0x0100-0x01FF: system n's record ([channel-modes.md](channel-modes.md) 7.1) | none (codeplug data) | the system's type built |
| 0x0200 | System entries | record list | 0x0200-0x02FF: a system's sites, channels and plan rows ([channel-modes.md](channel-modes.md) 7.2) | none | the system's type built |
| 0x0300 | System secrets | record list | 0x0300-0x03FF: system n's own secret ([channel-modes.md](channel-modes.md) 7.4) | none | the system's type built |
| 0x0400 | Channel tags | record list | 0x0400-0x07FF: channel n + 1's kind and parameters ([channel-modes.md](channel-modes.md) 2) | none | read in every build |
| 0x0800 | Short data poll | record list | 0x0800-0x08FF: DMR Tier III system n's short data poll format, size and the radio's reply ([dmr-trunking-codeplug.md](dmr-trunking-codeplug.md) 5) | none: ISO 8 bit, 4 blocks, no reply | Tier III trunking in the build (`CONFIG_DMR_TRUNK`) |
| 0x0900 | Supplementary data | record list | 0x0900-0x09FF: the supplementary user data format and octets the radio offers with each call on DMR Tier III system n ([dmr-trunking-codeplug.md](dmr-trunking-codeplug.md) 5) | none: no data offered | Tier III supplementary data in the build (`CONFIG_DMR_TRUNK_SUPL`) |
| 0x0A00 | Mode settings | record list | 0x0A00-0x0AFF: kind n's radio-wide record ([channel-modes.md](channel-modes.md) 5.5) | none | the kind built |
| 0x0B00 | Pagers | record list | 0x0B00 + i: pager i's two-tone / QCII kind, cap code, tones and lengths, contiguous ([paging.md](paging.md) 3.1) | CPS Paging tab | paging in the build (`CONFIG_PAGER`) |
| 0x803C | MDC ID | uint | W2WFP build: the radio's MDC-1200 unit ID, 0-65535, typed and shown as its four hexadecimal digits; every burst carries it; 0 = none ([mdc1200.md](mdc1200.md) 3) | none (a codeplug setting) | `CONFIG_FM` |
| 0x8048 | Pager gap | uint | W2WFP build: the silence between a page's tones, ms, 0-2000; every page keys with it ([paging.md](paging.md) 3) | 0 | `CONFIG_PAGER` |
| 0x8049 | Pager first tone delay | uint | the silence before a page's first tone, ms, 0-2000 | 0 | `CONFIG_PAGER` |
| 0x804A | Pager sidetone | enum | the page played through the speaker as it goes out: 1 on, 0 or absent off | none | `CONFIG_BEEP` and `CONFIG_PAGER` |
| 0x804C | FM radio presets | string | W2WFP build: the FM radio's presets, u16 LE each in 10 kHz units (9810 = 98.1 MHz), at most 20 ([w2wfp.md](w2wfp.md) 47). Written by the radio, never by the CPS | none (the radio) | `CONFIG_BCAST_FM` |
| 0x804D | FM radio station | string | W2WFP build: the FM radio's last station, u16 LE in 10 kHz units. Written by the radio, never by the CPS | none (the radio) | `CONFIG_BCAST_FM` |
| 0x8050 | Identity scope | string | W2WFP build: one byte, which identity values are per zone: bits 0-3 the DMR, NXDN, P25 and MDC ID, bit 4 the DMR alias, bit 5 the NXDN alias; absent = all global ([w2wfp.md](w2wfp.md) 50) | CPS Radio tab, Identity | none |
| 0x8051 | DMR talker alias | string | W2WFP build: the DMR talker alias, printable ASCII, at most 16; absent = none sent (the radio name is not used) ([w2wfp.md](w2wfp.md) 50) | CPS Radio tab, Identity | `CONFIG_DMR_TALKER_ALIAS` |
| 0x8052 | Zone DMR IDs | string | W2WFP build: each zone's DMR ID, u32 LE, in zone order, cut after the last zone with one; 0 = the global ID ([w2wfp.md](w2wfp.md) 50) | CPS Radio tab, Identity | `CONFIG_DMR` |
| 0x8053 | Zone NXDN IDs | string | each zone's NXDN unit ID, u16 LE (as 0x8052) | CPS Radio tab, Identity | `CONFIG_NXDN` |
| 0x8054 | Zone P25 IDs | string | each zone's P25 unit ID, u32 LE (as 0x8052) | CPS Radio tab, Identity | `CONFIG_P25` |
| 0x8055 | Zone MDC IDs | string | each zone's MDC unit ID, u16 LE (as 0x8052) | CPS Radio tab, Identity | `CONFIG_MDC` |
| 0x8056 | Zone DMR aliases | string | each zone's DMR talker alias, 16 bytes padded with NULs (as 0x8052); empty = the global alias | CPS Radio tab, Identity | `CONFIG_DMR_TALKER_ALIAS` |
| 0x8057 | Zone NXDN aliases | string | each zone's NXDN alias, 14 bytes padded with NULs (as 0x8056) | CPS Radio tab, Identity | `CONFIG_NXDN` |
| 0x8058 | Callsign | string | W2WFP build: the callsign the SFR CW ID and APRS send, A-Z, 0-9 and /, at most 10; absent = none (the radio name is never sent) ([w2wfp.md](w2wfp.md) 50) | CPS Radio tab, Identity | none |
| 0x8047 | MDC sidetone | enum | W2WFP build: a short beep after a release burst, 1 on, 0 or absent off ([mdc1200.md](mdc1200.md) 2) | none | `CONFIG_BEEP` and `CONFIG_FM` |
| 0x803D | Channel MDC mode | string | W2WFP build: byte n - 1 is channel n's MDC-1200 mode: 0 off, 1 on PTT press, 2 on release, 3 both ([mdc1200.md](mdc1200.md) 3) | none | `CONFIG_FM` |
| 0x803E | Channel MDC ID | string | W2WFP build, retired in v1.9.3: channel n's own MDC unit ID of earlier versions (two bytes each, u16 little endian) was replaced by the one radio-wide ID; read as absent, never written, dropped on a save ([mdc1200.md](mdc1200.md) 3) | none | `CONFIG_FM` |
| 0x803F | Mic gain FM | uint | W2WFP build: FM's microphone gain, 0-10, 2 dB a step as 0x802E; absent = the radio's Mic gain ([w2wfp.md](w2wfp.md) 36.4) | none | `CONFIG_FM` |
| 0x8040 | Mic gain DMR | uint | DMR's (as 0x803F) | none | `CONFIG_DMR` |
| 0x8041 | Mic gain NXDN | uint | NXDN's (as 0x803F) | none | `CONFIG_NXDN` |
| 0x8042 | Mic gain P25 | uint | P25's (as 0x803F) | none | `CONFIG_P25` |
| 0x8044 | Pager names | string | a count of pagers, then a length byte and its UTF-8 name each, by index ([paging.md](paging.md) 3.1) | CPS Paging tab | `CONFIG_PAGER` |
| 0x8045 | Channel pager | string | byte n - 1 = pager index + 1 for channel n (0: none), trimmed after the last one given ([paging.md](paging.md) 3.1) | Mode/Channel's Pager row | `CONFIG_PAGER` |
| 0x8046 | Pager alert sound | record | a count of 1-3 tones, then each frequency and length (u16 LE), ([paging.md](paging.md) 5.2) | CPS Paging tab | `CONFIG_PAGER` |
| 0x804B | Channel page group | string | byte n - 1 = page group + 1 for channel n (0: none, the channel's single pager), trimmed after the last one given ([paging.md](paging.md) 3.1) | Mode/Channel's Pager row | `CONFIG_PAGER` |
| 0x8060 | Page groups | record list | 0x8060-0x809F: page group g is key 0x8060 + g, 11 bytes: a count (1-10), then ten pager indexes + 1, the unused slots 0 ([paging.md](paging.md) 3.1) | CPS Paging tab | `CONFIG_PAGER` |
| 0x8043 | Contact MDC | string | W2WFP build: byte n - 1 = 1 for contact n of mode MDC 1200, its ID an MDC unit ID ([mdc1200.md](mdc1200.md) 3); the radio names no digital call from one | none | `CONFIG_FM` |
| 0x1000 | Targets | record list | 0x1000-0x17FF: call targets the contact record can't hold ([channel-modes.md](channel-modes.md) 5.2) | none | a kind that uses them built |
| 0x1800 | Target lists | record list | 0x1800-0x18FF: receive lists of targets ([channel-modes.md](channel-modes.md) 5.3) | none | a kind that uses them built |
| 0x1900 | Traffic keys | record list | 0x1900-0x1CFF: keys that encrypt traffic, each a system's ([channel-modes.md](channel-modes.md) 5.4) | none | a type that uses them built |
| 0x1D00 | Zone tags | record list | 0x1D00-0x1DFF: reserved for per-zone mode records ([channel-modes.md](channel-modes.md) 5.6) | none | none yet |

**Radio's own copy** is the setting's field in the settings store ([settings-store.md](settings-store.md) 3). Every
scalar key has one (3.2).

**Requires** is what a radio needs for the key to do anything: build switches (`CONFIG_*`) and board capabilities
(`CAP_*`), generic wording, no radio names. It is the seed of a per-radio support registry: a tool will derive from it
which keys a radio supports, so a row's requires is written for that, not for a reader's guess. A key a radio doesn't
support is still kept and carried (4).

A key is listed in four places: this table, `CODEPLUG_KEY_*` in `core/codeplug/codeplug_kv.h`, a row of a firmware
table (5.1) and a row of the Codeplug Editor's `KEYS` (7). `tools/check_keys.py` checks that they agree: the same
keys, each once, of the same type.

### 3.1 Types

A type names how a value is encoded, never how wide it is. A value's length (2.2) is the width.

| Type | Encoding |
|---|---|
| uint | Unsigned, little endian, 1 to 8 bytes. A shorter value zero-extends when read, so a setting that outgrows its width (u8 to u16 to u32) is stored in more bytes under the same key, and an older reader still reads a value that fits its width |
| int | Signed, little endian, 1 to 8 bytes. A shorter value sign-extends from its stored length |
| bool | A uint: 0 = off, anything else on; a writer stores 0 or 1 |
| enum | A uint. Values are only appended: a value never changes meaning |
| id | A uint DMR ID, at most 16776415 (`CODEPLUG_DMR_ID_MAX`). 0 is a value (the setting off), not absent |
| string | The bytes of the value, no terminator, length from the entry |
| record | Fixed fields in a fixed order, each of a stated size, for settings that are only valid together (3.2). It grows by appending fields (4) |
| record list | A key family (below): one key per record, each record's value is of the type its row names |

uint, int, bool, enum and id are the **scalars**. A scalar is one number, so it grows only in width, never by
appended fields.

**A value the reader can't take reads as if the key were absent.** That is an empty scalar, one longer than 8
bytes, a number wider than the reader's field, a number outside the range its row gives, an enum value the reader
doesn't know, and an ID above 16776415. The radio then keeps its own setting (5). Nothing is clamped: a tool that
writes 200 where a radio takes 1 to 10 hasn't set 10.

A type is never redefined, and a new meaning gets a new key.

A new key is added to this table in the same change that first writes it.

### 3.2 Giving a setting a key

- **One key per setting.** Settings that are independent get a key each, so a codeplug can carry one without the
  others, absent works per setting, and the Codeplug Editor shows each as a field.
- **A record for settings that are only valid together.** If taking one from the codeplug and the other from the
  radio's own copy could give a combination nobody set (a target ID with the other's "is a radio" flag), they are one
  key of type record, present or absent as a whole.
- **Every scalar and record key has the radio's own copy** in the settings store, and the key holds over it (5). A
  setting never lives only in the area: with another firmware's codeplug the area reads empty and can't be written,
  and the setting must still work and still be set from the menu. A key family (below) is the exception: a list is
  codeplug data and has no second copy.
- **Numbers are taken in order.** A scalar or record key gets the next free number from 0x0001 up. Related keys
  need no block of their own: a reader walks every entry whatever the numbers (5), so neighbors save nothing. The
  number is settled when the change merges; two open changes that took the same number renumber the later one.

**Key families.** A feature with many instances of one record (a list of records, one per entry) owns a contiguous
key range: one key per instance, record n at base + n. The range is assigned here as one row (base, size, value
format) in the same change that first writes it. Each instance is then an ordinary key: absent, present, grown and
kept by the rules in 4, and a reader walks the range (`codeplug_kv_next`, 5) rather than looking up each key.

A list that belongs to a radio's controls is a family too: the keypad buttons, one key per button, each value the
button's action. Ranges are assigned in blocks of 256 from 0x0100 up (0x0100-0x01FF the first), so a family can grow
to its block and no further without a new row. A list that may outgrow a block is split into two families by the
change that needs it, never by moving the first.

### 3.3 The signaling tone records

One record per event, because a chain's steps are only valid together and the outputs go with the event they sound
for. 32 bytes, little endian (the first version's record had five steps and 17 bytes: the first five steps are laid out as
it had them, and the other five follow):

| Offset | Size | Field |
|---|---|---|
| 0 | 1 | Output in DMR: 0 the radio's own sound, 1 off, 2 speaker, 3 on air, 4 speaker and on air |
| 1 | 1 | Output in FM, the same values |
| 2 | 10 | Frequencies of steps 1 to 5 in Hz, u16 each; 0 is a pause. Multiples of 10, at most 3400 |
| 12 | 5 | Lengths of steps 1 to 5 in units of 10 ms. A step of length 0 ends the chain, and a chain with no step is the event's own sound. At most 90 (900 ms) |
| 17 | 10 | Frequencies of steps 6 to 10, as above |
| 27 | 5 | Lengths of steps 6 to 10, as above |

- A record shorter than 32 bytes (the first version's 17, say) reads with the missing fields zero. A longer one (a later version) is read from the
  front.
- The record is absent for the reader when a field is outside what the setting takes: an output of 3 or 4 for the end
  of a reception, a frequency over 3400 Hz or not a multiple of 10, or a length over 900 ms. Nothing is
  clamped (3.1).
- A record whose key is present holds over the radio's own copy (5.2). The radio writes the whole record when one of
  its fields changes from the menu, and keeps the bytes after the 32nd (4).

## 4. Rules for readers and writers

- **Absent means "the codeplug says nothing".** The firmware then keeps what it already has (5). It is not the same
  as 0 or off. A tool that wants a setting off writes the key with the off value.
- **Unknown keys are kept.** A writer copies every entry it doesn't know, in order, byte for byte.
- **Values only grow.** A scalar grows in width (3.1). A record grows by appended fields: a reader takes the fields
  it knows from the front and ignores the rest, and a record shorter than a reader expects gives the default for the
  missing fields. A field's meaning never changes. A new meaning gets a new key.
- **A scalar is written whole**, in the width the writer stores. **A record is written from the front**: a writer
  that knows fewer fields than the stored value holds sets its fields and keeps the bytes after them
  (`CODEPLUG_KV_HEAD`), so an older tool doesn't cut off a later version's fields.
- **One entry per key.** A reader takes the first. A writer drops later ones.
- **Order.** A writer replaces a value in place, appends a new key at the end and closes the gap when it removes one.
- **Removing** takes out every entry of the key. Removing a key that is absent changes nothing and writes nothing. A
  set to the value the key already has writes nothing either.
- **Several changes, one rewrite.** A writer applies all the sets and removes it has in one rewrite of the sector, all
  or none: if one doesn't fit, nothing changes.
- **Writing over an invalid area** starts a new one: the header, then the entries being written. Unknown bytes in an
  invalid area aren't kept, because nothing in them could be read.
- **Erased bytes after the data** are written 0xFF, as the erased sector. The CRC covers only the data length.

## 5. Firmware

| Call | |
|---|---|
| `codeplug_kv_get(key, buf, max)` | The value's length (copies at most `max` bytes), or -1 when the key is absent or the area invalid. Checks the whole area (its CRC) each call |
| `codeplug_kv_begin(&c, lo, hi)`, `codeplug_kv_next(&c, &key, buf, max)` | A walk over the keys `lo`..`hi` in the area's order, a later entry of a key skipped. The area is checked once, at the first `next`; each later one reads the header again and ends the walk if the area changed. The cursor is on the caller's stack |
| `codeplug_kv_uint`, `codeplug_kv_int`, `codeplug_kv_id` | A scalar from a value already read (3.1); false for one the reader can't take |
| `codeplug_kv_write(ops, n)` | Applies `n` sets and removes (`len` = `CODEPLUG_KV_REMOVE`) in order, then one journaled rewrite through the shared sector buffer. `len \| CODEPLUG_KV_HEAD` sets a record from the front (4). All or nothing. Moves `codeplug_kv_serial()` when a byte changed, not `codeplug_serial()`, so a key written doesn't reload the whole codeplug; a batch that changes nothing writes nothing |
| `codeplug_kv_set(key, value, len)`, `codeplug_kv_remove(key)` | One op through `codeplug_kv_write` |
| `codeplug_kv_commit(addr, sector)` | A raw sector write at flash address `addr` under the transfer rule (6): the sector is written unless the radio's must stay (`codeplug_kv_keep`), which counts as written |
| `codeplug_kv_serial()` | Moves whenever the keys may read differently: a key written, and every change of `codeplug_serial()` (a CPS commit, a TFTP write, another firmware's codeplug found, accepted or replaced). The one thing an owner of keyed settings watches |

Reads keep nothing of the area in RAM. A cache of the checked state was left out: it would cost RAM on every radio,
every path that writes the sector raw (CPS shim, fast protocol, TFTP) and every change of the foreign-codeplug state
would have to drop it, and a write made outside the running firmware (the stub, the bootloader) can't. A walk gives
the same saving for keys read together.

The writes need no built-in codeplug to be stored first. The area is apart from the channel records, so it
doesn't materialize the built-in set ([codeplug-native.md](codeplug-native.md) 2). It fails while a CPS session holds
the shared sector buffer, or when the storage region isn't ours ([settings-store.md](settings-store.md) 5).

### 5.1 Tables of keyed settings

Scalar keys are applied through tables (`core/codeplug/codeplug_keys.c`). An owner of settings has one table, a row
per key: the key, its type, the setting's range, whether the build has it, and the offset and size of a field in the
owner's settings struct, so a struct has one table. The owner is whatever holds that struct: the radio core holds
the data service's settings (`radio_keys` in `core/radio/radio_keys.h`) and the Settings > Sound tones
(`radio_tone_rows`, next to it), and a block of UI settings would be the UI's, in `core/ui/`. There is no table of all
keys: the radio core doesn't reach into the UI's settings, nor the other way.

| Call | |
|---|---|
| `codeplug_keys_apply(rows, n, &settings)` | One walk: every key that is present and holds a value the setting takes (3.1) goes into its field. True when a field changed |
| `codeplug_keys_store(rows, n, &was, &now)` | Writes the key of every field that differs, in one batch. The rule below |
| `codeplug_keys_find`, `_field`, `_set_field`, `_valid` | One row: for a menu row or a debug link field |

An owner uses them the same way everywhere: read its settings, apply the table, and set the settings once if
anything changed. A new scalar key is a row there, a row in section 3 and a row in the Codeplug Editor (7), and no
code.

A setting that isn't a plain field (bits packed into a byte) is unpacked by its owner into a plain struct first. The
tones are: `radio_settings_t.tones_off` holds a bit per tone, set when it is off, and `radio_tones_unpack` /
`radio_tones_pack` turn it into the four bools of `radio_tones_t` and back. A record key is read and written by its
owner with `codeplug_kv_get` and a `CODEPLUG_KV_HEAD` set.

### 5.2 A key and the radio's own copy

- **A key that is present holds the setting.** The owner applies its table at start and whenever
  `codeplug_kv_serial()` moves, and again when the setting changes another way, before it is saved: such a change is
  put back.
- **A key that is absent leaves the setting as the radio has it.** So a codeplug written by a tool that doesn't carry
  the area doesn't change how the radio behaves.
- **The radio's own copy follows the key.** The setting in force is what the settings store saves, so after a key
  is removed the radio keeps the key's last value.
- **Setting a keyed setting on the radio** (the menu, the debug link) is one rule, `codeplug_keys_store`:
  1. The key is written if the area can be written, whether or not it was present. A CPS read then shows the radio's
     setting.
  2. If the area can't be written and the codeplug holds no such key, the setting is saved as the radio's own.
  3. If the area can't be written and the key is present, the change is refused: the key would put the old value back.
- **Another firmware's codeplug** (`codeplug_foreign`, [codeplug-native.md](codeplug-native.md) 2): the area reads
  empty and can't be written. By the rule above every keyed setting still works and can still be set, as the radio's
  own, and the "Old codeplug" question isn't asked for it. Start new erases the area with the rest: keys from before
  the other firmware don't come back in the clean codeplug. Use anyway makes the area live again as it is stored.
- **A factory reset** resets the radio's own copies and leaves the codeplug, so a key that is present still holds.

The ARS server and the IP gateway are set from the menu (Settings > Connections > Data services, [ui.md](ui.md)) and
the debug link's DMR_DATA SETTINGS and IP_SETTINGS ([debuglink.md](debuglink.md) 3.12). The tones are set from
Settings > Sound.

Debug link view `cps`: `cpkv.state` (`valid`, `empty`: no area, `bad`: invalid, `newer`: a later version),
`cpkv.length` (data length) and `cpkv.keys` (entries).

## 6. Transfers

Every path that reads the codeplug reads the area. When a path writes the area's sector, the radio keeps its own
sector if

- its area is valid (2.3) and the sector written isn't, or
- its area is of a newer version (never written, 2.1).

Otherwise the sector goes in as sent. A file from a tool or a firmware that doesn't carry the area holds 0xFF there,
so writing it back never erases the radio's keys. A tool that wants every key gone writes a valid area with no
entries: that is taken.

The radio applies the rule itself (`codeplug_kv_commit`) where the sector is committed, so it holds for any tool,
including CPS software that knows nothing of the area:

| Path | Read | Where the radio applies the rule |
|---|---|---|
| Open-firmware CPS shim (`X` 3, [open-firmware-cps.md](open-firmware-cps.md) 2.2) | yes | at the sector's commit. The data writes may come in pieces of any size: the pending sector holds the stored bytes with the data over them, and that whole sector is judged. A write of part of a valid area leaves it invalid, so it is kept |
| Fast protocol ([cps-fast.md](cps-fast.md) 3.4) | yes | at END (direct), at the slot's copy (staged, and the boot's resume) |
| TFTP `codeplug.bin` ([tftp.md](tftp.md) 3) | yes | at the sector's copy in the commit |
| qdmr | no | never writes it |
| A whole data flash backup and restore | yes | not applied: raw flash |

A kept sector is acknowledged as written, so the CPS doesn't fail. A CPS that reads the sector back to verify it
sees the radio's bytes.

The host tools apply the rule as well, before they send: the Codeplug Editor writes the area only when one of its
fields changed (7), and `tools/cps_client.py` (default regions `radio`) and `tools/cps_fast.py` send it only when the
file's is valid and the radio's isn't of a newer version. That covers radios on firmware from before the radio-side
rule. Their `verify` leaves the area out by the same rule, so a kept area isn't reported as a difference.

## 7. Codeplug Editor

The editor's keys are one table, `KEYS` in `kv.js`: the model's field, the key, the type, the bytes it stores and
the range. Decoding, encoding and validation follow the row. The Radio tab shows each key as a field. A field left
empty is an absent key. Typing a value writes the key; for an ID, 0 turns the setting off.

The editor reads and writes the sector with the other EEPROM regions and keeps entries it doesn't know. On a write
to a radio it sends (`areaForWrite`):

| Case | What goes to the radio |
|---|---|
| The radio's area is of a newer version | The radio's own, untouched |
| A file or draft was opened, or the destination radio changed | The file's valid area, including its channel tags and systems |
| The codeplug was read from or successfully written to this connection, and the edit changed no key | The radio's own. An unchanged key doesn't put an old menu value back |
| The edit changed keys and the radio has a valid area | The radio's area with only those keys set or removed. Every other key keeps the radio's value |
| The edit changed keys and the radio has no valid area | The file's area |

The merge baseline applies only to the radio connection that supplied it. Opening a file or draft clears that
association. A successful write establishes a new baseline; a different or unknown chip UID clears it.

## 8. The native codeplug

The native codeplug ([codeplug-native.md](codeplug-native.md) 4) carries these keys, with the same numbers, value
encodings and rules, as one record in this entry format. A key defined here is never renumbered or translated: a
conversion copies the entries as they are. There is one key space for both formats.

## 9. Open

- Whether the open-firmware CPS and Codeplug Studio write this range is not known. If they write erased bytes
  there, the radio keeps its sector (6). A CPS that verifies its write by reading back would then report a mismatch
  there.
- An area of a newer version can't be replaced by an older firmware or tool (2.3, 6), by design. A radio taken
  back to older firmware then runs on its own copies and can still set every setting (5.2), but no tool can push keys
  to it. A way to replace the area on purpose (a tool's "Replace the settings area", after a confirmation, which the
  radio accepts) is not built.
- The header is outside the CRC. A damaged version byte reads as an invalid area (version 0) or as a newer one.
- Per-channel settings: a key whose value starts with a channel number, or a table key. Not needed yet.
- The signaling tone records (3.3) are the first record keys: the firmware sets them from the front
  (`CODEPLUG_KV_HEAD`, `codeplug_keys_store_record`) and so does the Codeplug Editor (`putKeys`).
