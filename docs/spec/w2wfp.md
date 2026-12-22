<!-- SPDX-License-Identifier: MIT -->

# W2WFP build

The W2WFP build is RadioFoundry with changes for a radio run the way a Kenwood KPG-D1 personality-mode fleet runs:
the tones, the PTT feel, the buttons, the scan and the home screen, all set from the Codeplug Editor. Each change is
kept apart (`W2WFP` in comments) so it can be carried onto a newer upstream.

## 1. Keys

The build's settings go in the codeplug's settings area ([codeplug-settings.md](codeplug-settings.md)) under keys
0x8001-0x8FFF. Upstream gives 0x8000 up to development and never releases a key there, so these numbers can't meet a
key upstream adds later. `tools/check_keys.py` takes this range as well as 0x0001-0x7FFF. Firmware without the build
keeps the keys and ignores them; the editor shows them on the Radio tab.

| Key | Setting | Section |
|---|---|---|
| 0x8001 | PTT hold delay | 2 |
| 0x8002 | Up/Down on Home | 3 |
| 0x8003 | Auto lock | 3 |
| 0x8004 | Home layout (Simple mode) | 4 |
| 0x8005 | Start screen | 5 |
| 0x8006 | Hide talkgroup (per channel) | 4 |
| 0x8007 | Talkgroup display | 4 |
| 0x8008-0x800A | KPG systems, personalities, linked copies (the editor's) | 7 |
| 0x8029 | Display style (Standard, Tactical, Modern) | 29 |
| 0x802A | Mode (Bright mode, Dark mode) | 29 |
| 0x802B | Clock's hours from UTC | 29 |
| 0x802C | Home extras (last caller, protocol line) | 29 |

## 2. PTT

**Tones by mode.** The signaling tones' DMR column ([radio-features.md](radio-features.md) 4.3) is the digital column:
P25 and NXDN take it too (upstream gave them the FM column). The editor calls it "Digital output (DMR, P25, NXDN)".

**Press tone on P25 and NXDN.** With the digital start tone set to sound on the speaker, PTT plays it and the radio keys
when it is over: the tone, then the talk path, as a Kenwood does. Left at its default, the radio keys at once, as
upstream does.

**Press tone on FM and DMR.** A start tone with a speaker copy — the plain "Beep", or PTT tone A or B (40) — plays
before the radio keys, in every mode, and the radio keys when it is over. That is what the tone is for: telling the
operator the radio is keyed. Left at its default nothing plays on key-up (unless a hold delay asks for the short talk
permit beep). The speaker copy after keying is no substitute: a board that closes its speaker's PCM route while it
transmits is silent then, and the DM-32 is one.

**Release tone on P25 and NXDN.** With the digital end tone set to sound on the speaker, it plays once the transmission
is off the air (the air interface's TX done), so the switch back to receive doesn't cut it.

**Hold delay** (key 0x8001, 0-3000 ms, absent or out of range = none). PTT pressed starts the delay; nothing keys.
Let go during it and nothing is sent. Held to its end: the press tone (P25, NXDN as above; on FM and on P25 or NXDN with
the start tone at its default, the short talk permit beep), then the radio keys. DMR keys at the end of the delay and its
own talk permit tone says when to talk. A PTT that would be refused (`tx_check`) skips the delay and is refused at once.
The delay is for the user's PTT only: VOX, the emergency hot mic and the host's audio key at once.

Code: `radio_sm.c` (`press_tone`, `ptt_gate_tick`, `ptt_request`, `ptt_go`), the radio core's `ptt_gate`,
`ptt_gate_ms`, `ptt_delay_ms` and `air_end_tone`. Tests: `test_w2_ptt_gate` in `tests/host/radioCoreTest.c` (NXDN
builds).

## 3. Buttons

**Key assignment from the editor.** The radio keeps what its programmable keys do in the codeplug's quick-key slots
([open-firmware-cps.md](open-firmware-cps.md) 7.2, `core/input/keyassign.h`); the radio's Settings > Keys writes them
there. The editor's Radio tab now reads and writes them too (Buttons): a row per key, its press and its hold, from the
`keyfn_t` list. A function a slot can't take (Monitor and Tone burst have no hold, nor a home key's press; Emergency is
hold only) isn't offered. An untouched image keeps its slots byte for byte; a change writes the layout 2 marker and all
nine roles. The DM-32UV's roles: SK1, SK2, then the home keys P1 and P2 (`boards/dm32/board.c`).

**Up/Down on Home** (key 0x8002: 0 channel, 1 zone, 2 talk target) and **Auto lock** (0x8003: seconds, 0 never) live in
the radio's own settings. When a codeplug lands (the key slots' reload, `ui_svc_storage.c` `w2_ui_keys`) a present key
is set over them through the menu's own setter, so the menu shows it and can still change it until the next codeplug.

Tests: `desktop/test/w2wfp.test.mjs` (the slots both layouts, the function list against `keyfn_t`).

## 4. Simple mode

Key 0x8004 (enum: 0 standard, 1 simple; absent = standard) picks Home's layout, taken when a codeplug lands with the
other UI keys (`w2_ui_keys`) and kept in RAM (`UI_SET_W2_HOME`, `ui_state_t.w2_home`). Simple Home is how a Kenwood shows
a channel: the zone's name small with the position in it (right), then the channel's name alone in the band down to the
separator, in the largest font it fits whole, in the transmit color while transmitting. No channel number, no talk
line (TG 1), no chips (RAN, NAC, rate, timeslot, color code, power). The activity area, the call screens and the status
strip are as before. The VFO and typed entry keep the standard layout. Code: `ui_screens.c` `draw_w2_home`.
The simulator's `w2home` token turns it on (`uiSimMm`, the simulator with P25 and NXDN: `make -C tests/host uiSimMm`).

**Calls in simple mode.** While a digital call is heard (DMR, P25, NXDN) the area under the separator shows who calls
(`draw_w2_call`): large, the DMR talker alias, else the caller's name (DMR: a contact or the ID database; P25 and NXDN: a
private contact with the unit's ID, looked up by the radio core once per new caller, `w2_air_name`, into
`radio_view_t.air_src_name`), else "ID n"; a name too long for one line wraps onto two at the space nearest its middle.
Then the ID when a name took the large line, the talkgroup (or "Private call"; a channel can hide the talkgroup: key
0x8006, a bitmap of channel numbers, the channel dialog's "Hide talkgroup (simple mode)", for an NXDN fleet that uses no
talkgroups), why the call isn't played (encrypted,
another talkgroup), and the signal meter at the area's foot. DMR's call screen and the standard activity area don't show
in simple mode; DMR's own TX screen still does (its talk permit and repeater states are said there). Tests: the NXDN
receive test checks the lookup (none for an unknown unit, a contact's name for a known one).

**Transmitting in simple mode** (every mode, DMR's too: no separate TX screen): TALKING in the transmit color and the
time, WAITING while a DMR transmission waits for the channel or the repeater, where PTT goes (unless the channel hides
the talkgroup), the time left (`draw_w2_tx`).

**Talkgroup display** (key 0x8007: 0 the number and the name, 1 the number, 2 the name; absent = both), on calls in and
out (`w2_target`). A name: DMR's from the contacts as upstream finds it; P25 and NXDN's from a group contact with the ID
(`w2_lookup`: the group called and the group PTT calls, once per new ID). No name: the number. A unit: "Private" first.

**PTT tones in the editor.** The Radio tab's "PTT press tone" and "PTT release tone" set the start and end signaling
tones plainly: Beep is the standard sound on the speaker in both columns (every mode), Off is off, Not set leaves the
radio's own; anything else set on the Signaling tones cards shows as Custom and is left alone.

## 5. Start screen

Key 0x8005 (enum: 0 RadioFoundry's, 1 the owner's; absent = RadioFoundry's), read once at start before the splash
(`ui_svc_w2_splash`, `ui_w2_splash`). The owner's start screen is the codeplug's boot text alone: line 1 centered in the
largest font it fits, in the accent color, a rule, line 2 under it; the board and the version small at the foot. With
no boot text it falls back to RadioFoundry's. Simulator token: `w2splash`.

## 6. W2WFP CPS, the desktop program

`desktop/` wraps the app (the Codeplug Editor, the flasher and the manual) as a desktop program for Windows and macOS,
the way a vendor's CPS installs. Electron, not the system WebView: Web Serial and WebUSB, which reach the radio, are
Chromium's. `main.js`
serves the built app pages (`desktop/build_app.py --out build/desktop-app`, copied to `desktop/app`) on 127.0.0.1 and a free port only, a secure context for Web
Serial that nothing on the network reaches; a path outside the app is refused. It grants the page serial, USB and HID
devices only, and picks the device itself (`select-serial-port`, `select-usb-device`): one candidate is taken, several
are listed by name and port. Links off the program open in the browser. Menu: File (Codeplug Editor, Install Firmware,
Quit), View, Help (Check for Updates…, Check for Updates Automatically, Manual, License and Credits, About). On macOS the program also has the system's own app menu, keeps running when its last
window closes, and the Dock icon opens a new one (the platform's convention).

**Update check** (`desktop/updater.js`, `desktop/settings.js`): after the window is up, the program asks GitHub for the
latest published release of `w2wfp/radioworks` (`releases/latest`; the tag-commit lookup is best effort). The version
compare reads `P2.4.0`, `v26.11` and plain product names (a `v` calendar name sorts below the `P` line); drafts,
pre-releases and tags that are not version names are ignored. `/api/update-check` compares the running CPS version
and, when a radio reported its VERSION reply, the radio's firmware: its `release=` name when present, else its
commit and commit time against the release tag's commit. Pages show a quiet notice naming the new version, whether
the CPS, the firmware on the radio, or both are out of date, and a link to the release page
(`desktop/cps/static/js/updatenotice.js`, wording under `update.` in each page's catalog); the dismissed version is remembered in the
browser. Help > Check for Updates… asks again on demand and shows `Open Release Page`; Help > Check for Updates
Automatically turns the automatic check off, saved in `<userData>/settings.json` (`autoUpdateCheck`). The check never
blocks startup: offline, a timeout, a non-200 reply or damaged JSON leaves no notice and no error. No third-party
service.

**Thank-you after a flash** (`desktop/cps/static/js/flasher/donate.js`): after a successful firmware install or
update (`flashFinished` with no error), the done view shows one low-key line inviting a coffee, with a `No Thanks`
choice to dismiss it. Its state machine (`none` → `pending` on flash start → `ready` on success, `shown` once the
done view takes it; a failure returns to `none`) keeps it out of write views, failed flashes, backups and restores,
and shows it at most once per flash. The link is one constant, `DONATE_URL` (`https://ko-fi.com/w2wfp`); an empty or
non-HTTP(S) value hides the coffee button and leaves only the thank-you.

The workflow builds both:

| Job | Runner | Files | Artifact |
|---|---|---|---|
| `desktop` | windows-latest | `W2WFP-RadioWorks-CPS-Setup-<version>.exe` (an installer with a desktop shortcut) and `...-Portable-<version>.exe` (runs without installing) | `w2wfp-cps-windows` |
| `desktop-mac` | macos-15-intel | `W2WFP-RadioWorks-CPS-<version>-arm64.dmg` (Apple silicon) and `...-x64.dmg` (Intel) | `w2wfp-cps-macos` |

Neither is signed with a paid certificate. Windows SmartScreen asks once ("More info", "Run anyway"). The Mac programs
are ad-hoc signed (`mac.identity: "-"`, `hardenedRuntime: false`), which needs no Apple Developer account: an unsigned
arm64 program is refused outright on Apple silicon as "damaged", while ad-hoc signing gives the bypassable
"unidentified developer" prompt (right-click → Open, or `xattr -cr "/Applications/W2WFP RadioWorks CPS.app"`). Both
chips are built rather than one universal file, to keep the download small. A Developer ID and notarization can be
added later with `CSC_LINK`/`CSC_KEY_PASSWORD`; nothing else changes.

A version tag publishes a release with the firmware (`radioworks_dm32.bin` and `radioworks_dm36.bin`), both Windows files and both `.dmg` files.
Nothing else is published: a run that isn't a tag keeps its files in the run's artifacts, for QA before a version is
cut. The
programming cable's USB-serial chip is supported by macOS 11 and later (CH340, CP2102); an FTDI cable needs its driver.

## 7. KPG-style System/Personality and Zone/Channel (editor)

Two Codeplug Editor tabs that program the radio the way Kenwood's KPG-D1/D3 do (`desktop/cps/static/js/editor/kpg.js`, the
data in `desktop/cps/static/js/codeplug/kpg.js`). The radio sees none of it: it reads plain channels and zones.

- **System/Personality.** The System List (add, delete, move); a system's General: name, protocol (Analog, DMR, NXDN,
  P25 conventional), and the Time-out Timer and Squelch Level its personalities share (Per personality: each keeps its
  own); its Personality List (add, copy, delete, move, edit). A personality is a channel record of the system; Edit (or a
  double click) opens the channel dialog. A new personality takes the system's protocol (NXDN and P25 with transmit on)
  and the lowest free "Per n" name. Changing a system's protocol changes its personalities'. Channels of no system
  (before systems, or made on the radio) are listed under "(no system)" until put in one.
- **Zone/Channel.** The Zone List (add, delete, move, rename); the zone's Channel List (add, delete, move); for the entry
  selected, Personality Assignment (System, then Personality: any zone takes personalities of any system), Personality
  Information (protocol, RX and TX, spacing, color code and slot or QT/DQT, power) and Channel Information (Channel Name,
  Scan Add). A zone holds at most 100 channels, of which at most 64 are talk group channels (kinds 1 DMR Tier III, 3 P25
  trunk, 5 Capacity Plus); the rest are conventional. The Zone List shows each zone's counts ("Talk groups N/64",
  "Channels N/100"), the Channel List heading shows the selected zone's, and adding or assigning a 65th talk group is
  refused with a message ("Zone full: 64 talk groups max."). Validation reports `too_many_groups`.
- **Linked copies.** A zone entry whose name or Scan Add differs from its personality's is a linked copy of it: a channel
  record that follows the personality (`syncKpg` before every save copies all but its number, name and scan skips) and
  goes when no zone uses it. Set the name and Scan Add back to the personality's and the entry is the personality again.
- **Storage** (settings area): 0x8008 the systems (protocol, squelch, TOT, name), 0x8009 each channel's system, 0x800A the
  links. A system's TOT and squelch go onto its personalities at each save. Undo covers the systems too.

Tests: `desktop/test/w2wfp.test.mjs` (systems, membership and links through a save and a read; a copy following its
personality; a personality removed; no systems, no keys).

## 8. Trunked systems in System/Personality (editor)

A system's protocol can be **P25 Trunked**, **DMR Trunked (Tier III)** or **Capacity Plus** (Capacity Plus and Linked
Capacity Plus). Such a system is a front for one system of the channel-mode layer (`channelmodes.js`, the Systems tab:
identity, sites, control channels or repeaters, band plan, roaming), made with it and named as it. Nothing new runs on
the radio: the firmware's P25, DMR Tier III and Capacity Plus followers do the work (`docs/spec/p25-trunking.md`,
`docs/spec/dmr-trunking.md`, `docs/spec/dmr-capacity-plus.md`).

- **Trunking box**: the system identity, the control channels for P25 and DMR Tier III (P25: typed here as a list of
  MHz; DMR: counted, set in the dialog) or the repeater pool count for Capacity Plus (set in the dialog, since the
  site has no control channel), **Listen only** (the system's transmit off: the radio never registers or keys, a
  scanner), and **Trunking Settings…**, the Systems tab's dialog for the same system.
- **Talkgroup List**: each talkgroup is a personality, a channel of the trunked kind (P25: 3, DMR Tier III: 1,
  Capacity Plus: 5) whose TX contact is the group contact with that ID (made when the codeplug has none), or **Scan
  all talkgroups** (the kind's follow-all bit: every call on the system). A new talkgroup starts as Scan all. A
  Capacity Plus group address is 8 bits, so its talkgroup ID is 1 to 255 (`TG_MAX`).
- **Storage**: 0x8008 ends with one byte per system, the number of its system on the channel-mode layer (0 none), only
  when some system is trunked; older readers stop before it. Without it a trunked system finds its system through its
  first talkgroup, then by type and name. Changing a system's protocol away from trunked, or deleting it, deletes its
  system on the channel-mode layer once no channel uses it.
- **Limits** (the firmware's, shown in the box): P25 Phase II (TDMA) voice channels are followed and heard, never
  transmitted on (upstream's Phase 2 receive, #1711), and the
  DM-32UV tunes VHF and UHF only; DMR is ETSI Tier III, Capacity Plus or Linked Capacity Plus, plus Connect Plus beta
  (receive only, kind 7). Hytera XPT and a non-standard Tier III are not followed. A zone holds at most 64 talk group channels (the radio's P25 scan and follower tables
  hold 64); the rest of its 100 channels are conventional.

Tests: `desktop/test/w2wfp.test.mjs` (a P25 trunked system, its control channel and talkgroups through a save and a read,
the link kept after its system is renamed).

## 9. One protocol per system; Group ID scan; no Channels tab (editor)

- **Names**: personalities are called channels throughout (System/Channel tab, Channel List, Channel Assignment).
- **No Channels tab**: channels are made and edited in their systems; a problem on a channel opens its dialog.
- **A system holds its protocol's channels**: FM analog only; DMR, NXDN and P25 conventional their mode or analog
  (as KPG's); P25 and DMR trunked their kind or analog (v1.3.0: a trunked system's analog channels show their
  frequency in the talkgroup list); Mixed (v1.3.0) analog, DMR, NXDN and P25 conventional (`kpg.js` ALLOWED). Mixed is
  stored as protocol 6 at 0x8008; an editor older than v1.3.0 reads it as FM and marks its digital channels. The channel dialog offers only those modes for a
  channel of a system. Changing a system's protocol changes the channels that no longer fit (analog stays where it
  may). Channels already in a system that don't fit are marked, with a button that moves each to the first system of
  its own protocol (made when there is none); channels of no system go the same way.
- **Group ID scan** (DMR, the channel's own, v1.6.0): the channel dialog's **Group ID scan (hear every group)** box
  (the grid has it as a column too). A channel with it hears every group on its frequency and slot, as digital monitor
  (any color code, either slot), with no MONITOR press, and at every scan stop on it ([dmr-voice.md](dmr-voice.md) 2).
  The RX Group List is not the way in then: its picker in the dialog, and its cell in the grid, are locked while the
  box is set (the list itself is kept, and shows again when the box is cleared). Stored as flag2 bit 0 of the channel
  record ([open-firmware-cps.md](open-firmware-cps.md) 7.3.3), read by the firmware into `channel_t.group_scan` and
  ORed into the listen filter's `hear_all` in `dmr_configure` (`radio_sm.c`).
- **Before v1.6.0** the list was the system's: **Group ID Scan (RX Group List)** on a system's General, stored at
  0x800B (a list number per system) and put on each of the system's digital channels at every save. That select is
  gone. A stored 0x800B is kept as read and no longer sets anything: the channel's own RX Group List is what a
  channel hears beyond its TX contact. (Channels written by an earlier version already carry their list in their own
  record, so nothing is lost.) A DMR channel with neither hears only its TX contact's group.

Tests: `desktop/test/w2wfp.test.mjs` (the box's byte in the record, the list lock and the channel's own list through a
save and a read; which modes fit which protocol).

## 10. NXDN: radio ID per system, group ID display, receive diagnosis

- **NXDN Radio ID** (editor, an NXDN system's General): the unit ID its channels send. Set, it makes (or updates) a
  channel-mode NXDN system (type 4) whose own ID it is, and every NXDN channel of the system names it; the firmware
  then sends that ID unless the channel has its own (`radio_nxdn.c` params). Blank: the radio-wide NXDN unit ID. The
  link is stored as a trunked system's (8): the byte after the systems in 0x8008.
- **Show talkgroup / group ID in simple mode** (editor, a digital system's General): sets every channel's own setting
  (`hideTg`, 0x8006) at once; a new channel takes its system's. Firmware: simple mode never shows group 0 (what a
  radio with no group set calls, as a Kenwood in talk-around).
- **Receive diagnosis** (firmware, simple mode on an NXDN channel, no call): for 4 s after the receiver drops frames,
  a warning line says why: "Heard RAN n, RX RAN is m" (frames of another RAN), or "Skipped RTCH out use u" (a clean
  LICH of a channel type a conventional channel doesn't take: its RF channel type, direction and functional channel).
  `nxdn_rx_t` keeps the last rejected RAN and counts such LICHs (`odd_lich`); the NXDN view carries both.

## 11. NXDN without group calls

Kenwood NXDN conventional channels are often run without Group IDs (Optional Signaling None, Selcall on PTT Off): a
call goes to group 0 and the RAN alone decides who hears it.

- **Firmware**: an NXDN channel's block byte 0 bit 3 (`NXDN_CP_NO_GROUP`, [nxdn-codeplug.md](nxdn-codeplug.md)) makes
  PTT call group 0 whatever the contact or RX group list (`nxdn_conv_load`); a selective squelch then reads as the
  RAN's (the engine's rx_gid 0).
- **Editor**: the channel's NXDN fields have **Call group 0 (Kenwood with no Group ID)**; an NXDN system's General has **Use Group IDs**, which
  sets it (and hides the group line in simple mode) on every NXDN channel of the system; a new NXDN channel follows its
  system. An NXDN system has no Group ID Scan list: NXDN receive doesn't read the list, and the firmware's PTT would
  call its first group.

## 12. NXDN through Kenwood repeaters: RTCH

Found on a Kenwood NXR-810 (NXDN conventional, repeat mode, 4800): the repeater and the radios in repeat mode send voice
frames with the LICH's RF channel type RTCH (`01`), not RDCH (`10`). Upstream took RDCH alone, so the radio heard
nothing through the repeater (the diagnosis line of 10 said "Skipped RTCH out use 2"), and sent RDCH, which the
repeater didn't repeat.

- **Receive** (`nxdn_rx.c` lich_ok): RTCH is taken as RDCH is. Of the frames taken, `rtch_mask` and `rdch_mask` keep
  which functional channels (bit n: USC n) came as which type; the session's engine starts them at 0. The screen's
  line says "Heard RTCH ... [usc]" for a few seconds after an RTCH frame.
- **Transmit**: a channel setting, **Transmit frame type** (editor) = the block's byte 0 bit 4 (`NXDN_CP_RTCH`):
  Direct (RDCH, the default and upstream's) or Repeater (RTCH), every frame (`nxdn_call_tx_t.rf_ns`, `rf_sf`). A
  repeater repeats each call in the type its sender used (on one site heard: a console's RDCH, a mobile's RTCH), so what is heard
  says nothing of what a repeater takes: the user sets it.
- **All Call**: simple mode shows NXDN group 65535 as "All Call".

Tests: `tests/host/nxdnTest.c` testRtch (an RTCH call heard whole, its masks; RCCH still not a call).

## 13. NXDN header repeated on repeater channels

Seen on the NXR-810: with RDCH the repeater reacted only when the DM-32 let go of PTT, as if it caught the release
frame and not the start of the call. On a split channel (TX and RX frequencies differ: `cfg.split`) the header frame
now goes three times (`nxdn_call_tx_t.extra_heads` = 2) after the preamble, so a receiver that misses the first while
the transmitter's synthesizer moves to the TX frequency still gets one. Receivers take the call once (tests/host/nxdnTest.c).

## 14. NXDN 4800 through the FM path (test)

Measured on the SDR (2026-11-24): the DM-32's NXDN 4800 signal is about 8.5 kHz wide against an NX-5300's 4.7 kHz.
The HR_C7000's 4FSK path sends 2400 symbols/s as doubled 4800 symbols/s through its DMR pulse filter, whose
response reaches about 2.9 kHz from the carrier where NXDN's reaches 1.4 kHz. A deviation change can't fix that, and
the modulator takes four levels only, so shaping in the symbol stream can't either.

The FM path (the APRS route: 8 kHz PCM through the prompt FIFO to the FM modulator, `hrc_afsk.c`) takes any waveform:

- `core/nxdn/nxdn_fm.c`: the call (`nxdn_call_tx`: header, superframes, release, the same LICH, RAN and frame types)
  as PCM, each symbol shaped with root raised cosine 0.2 at 2400 symbols/s: ten polyphase rows of eight taps, as 8 kHz
  is 10/3 samples a symbol. 25 ms of carrier first; after the release, the filter's tail.
- `hal_afsk_t.tx_gen_start` (`hrc_afsk.c`): a generator's samples instead of tones; `flat` clears FM_BANDWIDTH's
  band-pass and pre-emphasis bits for it.
- The radio core (`w2_fm_ptt`): with key 0x800C bit 0 set, PTT on a stored NXDN channel at 4800 leaves the digital
  mode, keys FM at 12.5 kHz on the channel's TX frequency and sends the call; PTT let go ends it with the release frame,
  then the channel is tuned again. Bit 1 inverts the waveform (the modulator's sense is not known yet), bit 2 sets
  `flat`. Key 0x800D is the PCM of an outer symbol (default 200).
- **Voice is silence for now**: the microphone is muted on this path, so a receiver shows the caller's ID with no
  audio. Step 1 is the waveform: width and shape on the SDR against a Kenwood, then a Kenwood showing the ID. Voice
  (the vocoder's frames from the microphone while the FM path sends) is step 2.

Tests: `tests/host/nxdnTest.c` testFmPath (the PCM read at symbol centres gives the call's symbols; its peak).

Retired in update 19: the FM path gave a narrow signal but its voice never decoded on a Kenwood (the FD6818 voice path
strips the low frequencies the 4FSK symbols need). The Radio tab no longer shows it, and the editor deletes keys 0x800C
and 0x800D on its next write. The firmware ignores 0x800C as well, so a radio that still holds the key from the test
transmits NXDN through the modem path without a codeplug write. The firmware code stays for a
later look.

## 15. Analog bandwidth, PTT when locked, night mode (update 19)

- **Analog Bandwidth** (System/Channel tab, General): Per channel, Narrow (12.5 kHz) or Wide (25 kHz), the Kenwood
  terms. Set, it goes onto every analog channel of the system at once and on each save (`syncKpg`), so a ham system can
  run Wide and a Part 90 one Narrow. Kept in key 0x800E (editor only). The channel form calls the choices Narrow and Wide.
- **PTT when locked** (Radio tab, Buttons): key 0x800F, 0 PTT is locked with the keys, 1 it still talks. Taken when a
  codeplug is written, as the radio's own Settings > Key lock > PTT when locked (`UI_SET_PTT_LOCKED`).
- **Night mode**: a key function, Night mode (`KEYFN_NIGHT` 20, `ACT_NIGHT`), on a press or a hold; it is last in the
  radio's own key menus. It toggles the screen between its colors and every color as its brightness in one hue, red or
  green (key 0x8010), with the backlight at its own level (key 0x8011, percent, 20 when absent). It works with the keys
  locked. RAM only: off at power up. On a 16-color panel (the DM-32UV) the palette is tinted as it is sent
  (`gfx_night`), so drawing and screen captures keep the true colors; a 1 bpp or 16 bpp panel only dims. The editor
  puts Night mode on SK2's hold when a color is picked and SK2's hold is Default or Nothing.

## 16. W2WFP RadioWorks logo

- The start screen (`W2WFP_LOGO`, set in boards/dm32/config.mk): the mark (the tower in the navy and gold disc, 140 px,
  `core/ui/w2wfp_logo.h`, 1.6 KB of flash run-length coded in navy, gold and white), "W2WFP" and "RadioWorks" in the
  radio's fonts, the owner's boot lines small under them, and the board, version and "RadioFoundry" along the foot.
  Key 0x8005: 0 (or absent) this screen, 1 the boot text large, 2 RadioFoundry's. `tools/w2wfp/logo_c.py` makes the
  header from `tools/w2wfp/w2wfp-mark.svg`.
- The editor and the Windows program: the mark as the app icon (icon.svg, icon-32.png, apple-touch-icon.png), the
  window and installer icon (desktop/icon.png, desktop/icon.ico; 16-32 px drop the outer waves), "W2WFP
  RadioWorks" in the header, and the Reverse-on-Navy lockup over the program's pages.

## 17. Import from RadioReference (editor)

The **EZ Importer…** (v1.3.0; it was Import RadioReference… and Import talkgroups…) on the System/Channel, Zone/Channel,
Talkgroups and Contacts tabs (codeplug/rr.js, editor/rrpart.js), and Open File for
a CSV with RadioReference's Alpha Tag column. It reads:

- a table copied from a RadioReference page and pasted: tab-separated lines; a line of one cell is a heading, and the
  last heading before a table names its section ("Amateur Radio", "2m Ham": "2m Ham")
- a CSV: the database's download ("Frequency Output", "Frequency Input", "Agency/Category", "PL Tone"…), a section per
  category, or any spreadsheet with the page's column names

Frequency tables become channels: Input is the transmit frequency (none: simplex); Tone is what the channel receives
with and Tone In what it sends (none: Tone). Tones: "114.8 PL", "023 DPL", "CSQ" (none), "NAC 293" (P25), "CC 1" (DMR),
"RAN 5" (NXDN). Modes: FM Wide, FMN Narrow, DMR, P25 (conventional), NXDN/NXDN48 (4800) and NXDN96; AM in the air band
(108-137 MHz: the channel is stored as FM and heard in AM, receive only, as [airband-and-broadcast.md](airband-and-broadcast.md) 3.1 says
of any channel there), while D-STAR and the rest are skipped and counted (P25 Phase II is a trunked system's talkgroup mode,
left out there: 17.1). **A row whose frequency (RX or
TX) is outside the radio's bands (65-108, 108-137, 136-174, 400-480 MHz) is left out whole and counted at the end**
(`radioBandOk`, codeplug/model.js): the radio could never tune it, so a military air or 700/800 MHz row becomes no
channel at all. Deprecated rows are skipped unless asked. A channel transmits only when
RadioReference tags it Ham (or Amateur), both its frequencies are in an amateur band and neither is in 420-430 MHz
(land mobile near the Canadian border, Line A), and the dialog allows that; the rest come in receive only (update 20:
the frequency alone no longer counts). One import is one KPG
system (v1.3.0; before, a system per protocol split a county's table): the table's digital protocol (FM when it has
none), or Mixed when it has more than one. It is named for the zone name given ("Erie County"; the default
"RadioReference": "RR <protocol>"); a conventional system of that name takes the channels, made Mixed when they don't
all fit it. Each section goes into a zone of its name
(split at the zone's capacity and at 64 talk groups; the rest go to the next zone, with a note). Talkgroup tables (DEC, Alpha Tag, Mode) become group contacts and receive-only talkgroup channels of a trunked system, a
zone per section (split at the zone's capacity and at 64 talk groups). The dialog picks that system itself (`pickTrunk`): the codeplug's only trunked system,
else the one named like the zone (for a CSV, the file's name); the user can pick another or Contacts only. With no
trunked system in the codeplug it says to add one first, instead of filing the talkgroups under Conventional. Nothing
is replaced; the import is one undoable change.

A copy of a page breaks a talkgroup row where a badge sits in a cell: the DEC on a line of its own and "ONLINE" (a live
feed) starting the next, or the mode ("D ") ending a line and "ENC" starting the next. The import joins them, drops
ONLINE and keeps ENC in the mode. A heading followed by the page's "Copy" button names its table, even when a note line
comes between them and the header row. The page's newer layout (2026-11) copies no header row for talkgroup tables: each is
its heading with the Copy button on the same line ("Law Enforcement Copy"), then bare rows of DEC, HEX, Mode, Alpha
Tag, Description and Tag. A row of that shape (a number, a hex number, a mode letter) where no table is open starts
one under the last heading; "Online" under a DEC is joined as ONLINE was. That layout writes encryption as "Enc"
(encrypted) and "enc" (partly encrypted). Talkgroup modes: D digital, T TDMA (Phase II), A analog; E or an ENC badge is
encrypted, e or an enc badge partly encrypted. Encrypted talkgroups can be skipped (Skip encrypted talkgroups, on by
default); the rest are counted.

### 17.1 A P25 trunked system page

A RadioReference trunked system page copied whole (Ctrl+A, Ctrl+C) and pasted makes that trunked system
(`parseRrSystem`, `previewRrSystem`, `importRrSystem` in rr.js). A paste is a system page when it has an info block with
a System Type; anything else is read as tables, as above. The menus, buttons, notes and footers around the blocks are
ignored.

| Block | What a copy gives | What it makes |
|---|---|---|
| Info | "Label:⇥value" lines, or the value on the next line: System Name, System Type, System Voice, System ID ("Sysid: 4F1 WACN: BEE00"), or Sysid, WACN, NAC on lines of their own | A KPG system of protocol `p25t` and the trunked system (type 3) behind it, named from System Name (before a colon, without a trailing "System", cut at a word to 16 characters). `fields.wacn`, `fields.sysid`; `fields.ccNac` is the sites' NAC when they agree, the page's when no site has one, else any |
| Sites | A table (RFSS, Site, NAC, Name, County, Frequencies; "1 (1)", "002 (2)") or one site's card ("RFSS 1 · 1", "SITE 001 · 1", "NAC 4F1"); each frequency on a line of its own, a control channel's followed by a "CTRL" line; an older copy marks one with a `c` ("851.0125c") and puts the frequencies in the row's cells | Per site with frequencies, a `sites` entry (cls 1: rfss, site; numbers past 254 unknown) and its control channels as `control` entries (cls 0, `control: true`, rxHz) in that site's group (0, 1, …) |
| Talkgroups | Tables under category headings | Group contacts and receive-only talkgroup channels (kind 3) of the system, a zone per category (split at the zone's capacity and at 64 talk groups) |

**Control channels.** When any frequency of a site is marked (CTRL or `c`), only the marked ones are its control channels.
When none is, every frequency of the site is: the radio hunts through them, slower to lock but working. The preview says
how many sites that is.

**The same system again** (same WACN and System ID; without them, the same name) is updated, not doubled: its identity,
sites and control channels are replaced (band plan and other entries kept), talkgroups already there are skipped, and new
talkgroup channels join the zone of their category's name while it has room.

**Listen only.** The trunked system is made listen only (its type's default) and every talkgroup channel receive only. An
update leaves the system's transmit setting as it was.

**Limits.** The sites and control channels go into the radio's mode entries (256, shared by all systems) and, with the
talkgroup channels, into the settings area (8 KB with its continuation, codeplug-settings.md 2.4): a site takes about 28 bytes, a control channel 18, a talkgroup channel
11. Sites get at most half of the free area when the talkgroups need the rest. If the result still doesn't fit (a save is
tried), the last talkgroups are left out, and their new contacts with them, then the last sites. Channels (1024),
contacts (1024) and zones (68) stop at their limits. Everything left out is counted in the result; the import never fails
for size. The preview warns before the import when a system won't fit whole.

**Phase 1 and Phase 2.** The firmware receives Phase II (TDMA) voice (`CONFIG_P25_PHASE2`, upstream #1711), so both
kinds of talkgroup are imported: D (FDMA) and T (TDMA), receive only like every imported talkgroup. The TDMA ones are
counted for the preview, and `phase2_system` notes a Phase II type. `rr.js` `PHASE2_RX` (or `opts.phase2Rx: false`)
brings back the old rule for firmware without Phase 2: TDMA talkgroups left out (`phase2_skipped`) and a page whose
every talkgroup is TDMA refused (`phase2_only`). Tested against a copy shaped like RadioReference's Regional Wireless
Cooperative page (sid 2508, WACN BEE08: listen only whatever the system says, the firmware's blocked WACN range).

**DMR trunking.** A DMR Tier III page imports as 17.3, a Capacity Plus or Linked Capacity Plus page as 17.4, and a
Connect Plus page (beta, receive only) as 17.5. Hytera XPT and a non-standard Tier III are still recognized and refused as
a trunked system, as is any other non-P25 system (Motorola Type II, EDACS, LTR): the System Type decides, so a Type II
system with P25 voice is refused too. A brand page with sites does offer its carriers as plain DMR channels instead
(17.3). A DMR page's talkgroups use mode `T` for TDMA: on a DMR system that is the normal two-slot voice and is not
counted as P25 Phase II, which applies only to a P25 page.

**Preview.** Before Import the dialog shows the system's name and type, WACN, System ID and NAC, the sites and control
channels, the talkgroups and categories, and the Phase II (TDMA, skipped), encrypted, partly encrypted and unmarked-site
counts.

### 17.2 Spreadsheets, and the DMR ID Database in Contacts (v1.3.0)

The EZ Importer takes the user's own spreadsheet too, saved as CSV or copied from Excel (tab-separated), when its header
row has the editor's own column names (`csv.js`: a channels table needs Name and an RX frequency, a contacts table Name
and ID). It is tried before a RadioReference table: a sheet's Name and Talkgroup columns would otherwise read as a
talkgroup table. Unlike Open File's CSV, which replaces the whole table, the rows are added (`rr.js` `importSheet`).

- **Channels.** Every column the channel CSV knows (Mode FM or DMR, frequencies, power, bandwidth, tones, color code,
  timeslot, TX Contact...). Also: **Talkgroup** (a number; also TG, TG ID, DEC), a group contact found by ID or made
  (named from TX Contact, else "TG n"); a TX Contact named "TG n" makes that group too; **Zone**, a zone per value
  (with "A zone for each heading"; else one zone of the dialog's name). **RX Only** decides transmit; a sheet without
  that column comes in receive only, as a RadioReference table does. The channels go into one system, as 17 says.
- **Contacts.** Name, ID, Call Type, Timeslot, System. **System** names the trunked (or NXDN) system the talkgroups
  belong to, so they land under Trunked and not Conventional; blank is a conventional contact. It is the same column the
  contacts table's CSV carries (`contacts.csv`, exported with the system's name), so a table round-trips. A row naming a
  system the codeplug doesn't have is reported and skipped, not filed under Conventional. A contact with the same ID and
  type already in the codeplug is skipped.

Cells that don't read are left at their defaults and counted. The **DMR ID Database** (RadioID.net) is no longer a tab:
it sits folded under the Contacts tab's contacts, opened by anything that used to show its tab.

Tests: `desktop/test/w2wfp.test.mjs` (a channel sheet with talkgroups, zones and RX Only added beside a channel already
there; one without RX Only; a contact sheet with a duplicate; RadioReference columns are not a sheet).

### 17.3 A DMR Tier III system page

A DMR Tier III page (System Type "DMR Tier 3", or "DMR Tier 3 Capacity Max") copied whole makes a **DMR Trunked**
system (`proto` "dmrt", the trunked system of type 1) the same way: its sites' control channels as `control`
entries, its talkgroups as group contacts and receive-only talkgroup channels (kind 1), a zone per category. A page
whose type or voice names **Capacity Max** is marked (`sp.capmax`, `sp.variant = "capmax"`, `fields.capacityMax =
true` in the system record, option bit 0x2000), shown as **Capacity Max (beta)**, and always imported listen only
(`x.tx = false`, `dmr_capmax` note), because standard Tier III registration on Capacity Max is not proven on air. It
reuses the Tier III follower: standard FID 0 control and grants are followed, Motorola FID 0x10 control messages are
ignored (dmr-trunking.md 1.1). Capacity Plus and Linked Capacity Plus have their own import (17.4), and Connect Plus
has its own receive-only beta import (17.5); Hytera XPT and a non-standard Tier III are refused (`trunk_dmr`), the page's type named.

RadioReference's system page doesn't publish the network's DMRLA (model, NET and site numbers), so the system is made
**listen only** with **Learn the system from the air** (`fields.learnSystem`) on: the radio takes the first site it
hears, whatever its network, and learns the channel numbers the site broadcasts. A color code the paste does give
("451.1125c (CC 3)") is kept; each control channel of a site that gives none takes any (`cc` null).

A DMR page is copied as a table row per site or, in today's layout, as a **site card**: the site's number ("001 (1)"),
its name and county in a row of its own, its frequencies on the lines below it, each control channel's followed by
"CTRL", under the heading "N FREQS · M CONTROL". The page's **LCN** is read where the copy gives one ("02 424.425", or
the channel number on a line of its own) and stored as the entry's `chan`; a site that gives none is counted in the
preview (`noLcn`) and the radio learns it. A frequency with no site card above it belongs to the site being read, so a
page copied without its headings still makes control channels. An entry the user added that isn't a control channel is
kept on the next import of the same system (by name).

**The radio's limits.** A DMR Tier III system on this radio runs **8 channels** in all (`T3_CHANS`) and tracks at most
**4 control channels** at once (`T3_CTRL`, `mode_t3.js`): a page with more control channels is cut to the first four, in
site order, and the import says how many were left out (`t3_ctrl_left`); the preview shows how many it keeps
(`keptControls`). The result says all this (`dmr_learn`).

**Brand pages.** Hytera XPT and a non-standard Tier III are protocols the radio doesn't follow, so they
are refused as trunked systems (`trunk_dmr`). Their sites' carriers are ordinary DMR channels the radio hears, though:
the dialog offers **Bring the sites' frequencies in as plain DMR channels** for a brand page that has sites, which makes
a zone per site of receive-only DMR channels (`importSystemFreqs`). A page without sites is still refused.

### 17.4 A Capacity Plus or Linked Capacity Plus system page

A Capacity Plus or Linked Capacity Plus page (System Type containing "Capacity Plus", not "Connect Plus") whose sites
give carriers makes a **Capacity Plus** system (`proto` "capplus", appended to `PROTOS` in 2.0): the radio's channel-mode
layer type 5 (`mode_cp.js`), listen only, holding the repeater pool and 8-bit group addresses. The page has no control
channel: each site's distinct carriers in page order become its repeaters, one carrier per repeater (`cpRepeaters`).
RadioReference's site table lists repeater frequencies (LCN 01, 02, ...), not receive/transmit pairs, so a repeater's
receive frequency is its carrier and its transmit frequency stays unknown (0, which a receive-only follower never
tunes). A repeater never crosses sites; the same carrier repeated across sites is kept once. The
pool is cut to `CP_REPS` (8) repeaters with a `cp_reps_left` note, and the system's options keep the import's defaults
(private calls and late entry on, follow-all off). A multi-site page also writes the explicit Linked Capacity Plus site
list (`cpSitePlan`): each page site whose repeaters form one contiguous run of the pool becomes a row
`{site, first, nrep}` with the page's 4-bit site number (1..15), first pool repeater and repeater count; a site that
would overlap or share a repeater, or falls past the pool, is left out and counted with a `cp_sites_left` note. One
site writes no site list (the whole pool is that site, version 1 record); two or more sites write the version 2 record
with the site list.

Its talkgroups become contacts and receive-only talkgroup channels (kind 5) on the system, a zone per category, the same
way as 17.3. A Capacity Plus group address is 8 bits: a talkgroup above 255 is left out and counted (`addr_range`), never
clamped onto another group. With no talkgroup left the import adds the system alone and notes `cp_no_tgs`. Re-importing
the same named system updates its repeater pool and adds new talkgroups without doubling existing ones. The radio
follows the rest channel and never transmits on the system (`cp_follow`).

**Limits and zones (2.4.0).** Both DMR trunked imports and the P25 one use the same `makeZones` splitter: a zone holds
at most `LIMITS.zoneGroups` = 64 talk group channels and `LIMITS.zoneChannels` = 100 channels in all. A category of
more than 64 talkgroups is split into "Name", "Name 2", ... at the 64th, and the import notes `zone_groups_split`.
The editor's Zone List shows the N/64 and N/100 counters and refuses a 65th talkgroup in one zone; validation reports
`too_many_groups`. Imported talkgroups are the same kind 5/1/3 channels the rest of the radio writes and reads, so the
counters, P25/DMR trunk followers, scan and validation treat them identically.

### 17.5 Connect Plus (beta, receive only)

A Connect Plus page (System Type containing "Connect Plus") makes a kind 7/type 7 system, listen only. Its multiple site
cards become programmed sites (site number, network ID from System ID DEC, up to 4), each site's LCN/Ctrl rows become
the 1..15 LCN table (page channel numbers above 15 are renumbered per site; Ctrl marks kept), and `T` / `T Enc`
talkgroups become 24-bit group contacts and receive-only kind 7 channels. `T Enc` rows are skipped by default and
counted; zones split at 64 talkgroups / 100 channels with the normal notes. The beta engine hunts control channels
(FID 0x06), validates SLCO 0x0A net/site, reads CSBKO 0x01/0x03, maps the grant LCN to the site frequency, follows
calls, and skips encrypted calls while showing them as encrypted. PTT is always refused. Field layouts need a real
capture to confirm (dmr-connect-plus.md 6).

### 17.6 A big system: its categories picked (1.9.10)

The settings area and its continuation (8 KB, codeplug-settings.md 2.4; 4 KB and about 250 talkgroup channels
before 1.9.10) hold about 500 trunked talkgroup channels besides the system itself. A region's system page can hold
more (CNYICC: 8 sites, about 800 talkgroups, half of them Phase II; its 420 Phase 1 talkgroups fit whole). On a system page with two or more
categories the dialog lists them with a checkbox each and how many talkgroups in each the radio can hear (Phase 1,
and not encrypted unless that box is unticked). Only the ticked categories are previewed and imported; the "too big"
warning, if any, says to untick until it clears. Phase II (TDMA) talkgroups are counted and imported (receive
only), with Phase 2 receive.

### 17.7 Invariants and proofs for the 2.4.0 DMR import and editor changes

For every changed section, the invariant, its bounds, and the proof that the code keeps it:

1. **DMR talkgroup mode `T` is not P25 Phase II counting.** Invariant: `previewRr(p, o).phase2` counts TDMA rows only
   for a P25 table (`o.phase2 !== false`); for a DMR, Capacity Plus or Tier III system page `o.phase2` is `false`, so
   `phase2 = 0`. Proof: `previewRr` increments `phase2` only inside `if (md.tdma)` and `if (opts.phase2 !== false)`;
   `previewRrSystem` passes `phase2: sp.proto === "p25"`, and `rrpart` passes `phase2: tr?.proto === "p25t"` for a
   standalone talkgroup table. `skipPhase2` stays tied to P25, so a DMR `T` row is never skipped: `rows` equals all
   non-encrypted rows and `phase2 = 0`. Bound: `0 <= phase2 <= rows <= |rows|`. Interaction: the same `T` row on a P25
   page still counts and imports as Phase II (existing Phase II test); on a DMR page it makes a kind 1/5 talkgroup
   channel (tests below).
2. **DMR site-table parsing.** Invariant: for a site row `NNN (x), Name, County, freqs...` every frequency is read
   once, a `Ctrl` tag marks the preceding frequency, and an inline LCN `n f` stores `lcn = n` with `0 <= n <= 4094`
   (the Tier III LCN range); unmarked sites keep all carriers as control channels. Proof: `freqRun` consumes at least
   one character per loop (a frequency, `Ctrl`, or one word skipped), so it terminates; `addFreq` deduplicates by Hz and
   ORs `ctl`, so each distinct frequency appears once with a single `lcn`. Interaction: `s.control` is a subset of
   `s.freqs` and `importDmrSystem` writes each control entry with its LCN as `chan` and checks `T3_CHANS`/`T3_CTRL`.
3. **Capacity Plus repeater pool.** Invariant: `cpRepeaters` makes one repeater per distinct carrier, in page order:
   `{rxHz: hz, txHz: 0, cc: sp.colorCode ?? null}`, never pairing two carriers as a repeater's RX and TX; the same
   carrier repeated across sites is kept once, and `|repeaters| <= |unique carriers across sites|`. The imported
   pool has `<= CP_REPS = 8` entries. Proof: the outer loop visits only `s.freqs` and `seen` removes a repeated Hz;
   `cpSitePlan` deduplicates within each site, keeps only the first `CP_REPS` carriers and `importCpSystem` notes
   `cp_reps_left` for the rest. Each repeater has `rxHz > 0`, `txHz = 0`, `cc` in `null` or `0..15` (from
   `sp.colorCode`), which is exactly the `mode_cp.js` validation range; the encoded block has `4 + 9*reps + 2*tgs`
   bytes for one site (version 1), or `+ 1 + 3*nsites` for version 2, with `reps <= 8` and `nsites <= CP_SITES = 8`.
   Interaction: `cpSitePlan` uses the same carrier-to-repeater order as `cpRepeaters`, so a multi-site page's site
   slices stay contiguous in the capped pool; `cp_plug_parse` accepts `tx_hz = 0` and the follower tunes only
   `rx_hz`, so all carriers of the page are in the pool the radio hunts.
4. **Capacity Plus talkgroup addresses.** Invariant: every imported CP talkgroup has `1 <= id <= 255`
   (`o.maxId = 255`); rows above 255 are skipped and counted (`addr_range`), never wrapped. Proof: `importTalkgroups`
   rejects `id > o.maxId` before creating a contact/channel, and `cpSystem.validate`/`encode` filter and validate the
   same 8-bit range. Bound: `|contacts| <= LIMITS.contacts`, `|channels| <= LIMITS.channels`, `|zones| <= LIMITS.zones`.
5. **Zone split invariant (64 talk groups, 100 channels).** Invariant: after any DMR/P25 system import, for every zone
   `z`: `|{c in z : isTalkGroupChannel(c)}| <= 64` and `|z| <= 100`; every imported channel appears in exactly one zone
   of its category (or zone name), and when a split happens `zone_groups_split` is noted. Proof: `zoneRoomTake` stops
   before the 65th talk group or the 101st channel, `makeZones` calls it for the existing merged zone and for each new
   zone until the list is empty, and `zoneMax(m)` is `<= 100`; `noteGroups()` records the first split. The partition
   holds by construction because each iteration pushes `list.slice(0, fit.take)` and advances `list = list.slice(fit.take)`
   with `fit.take > 0`. Interaction: `isTalkGroupChannel` includes kinds `{1, 3, 5}` (`TALK_GROUP_KINDS`), so Tier III
   (1), P25 (3) and Capacity Plus (5) talkgroups all count to the 64 limit; `validate` flags `too_many_groups` beyond 64
   and the editor Zone List shows N/64 and N/100.
6. **Editor protocol wiring for Capacity Plus.** Invariant: for every Capacity Plus system `s`, `protoOf(kind 5
   channel) = "capplus"`, `fits(s, c)` holds for channels of kind 5 and analog FM, a new talkgroup personality is kind 5
   with `system = s.trunk`, and its ID input accepts exactly `1..255`. Proof: `editor/kpg.js` has `KIND.capplus = 5`,
   `TG_MAX.capplus = 255`, `protoOf` maps `kind === 5` to `"capplus"`, `TRUNK.capplus = {kind: 5, type: 5}` and
   `ALLOWED.capplus = ["k5", "fm"]` in `codeplug/kpg.js`; `addPer` calls `ensureTrunk` then `makeProto` which calls
   `setKind(..., 5)` and sets `c.system = trunkOf(m, s)`. `trunkBox` shows the repeater count (not a control-channel
   error) for `capplus`. Interaction: the protocol dropdown displays `editor.w2k.proto_capplus` and help text
   `editor.w2k.trunk_help_capplus` (present in `en.json`), and the channel-mode layer reads back type 5 through
   `encode`/`decode`.
7. **Capacity Plus kind 5 dispatch (radio core).** Invariant: every Capacity Plus channel written by the editor as kind
   5 (`CODEPLUG_KIND_DMR_CP`) dispatches to the follower engine, never to Tier III or `parked`, and while it runs only
   the followed call's bursts reach the DMR call stack. Proof: `codeplug_kind_trunked()` and `codeplug_kind_group()`
   include kind 5; `parked()` lets kind 5 through on DMR; `t3_channel()` loads the type 5 record with `cp_plug_load()`
   and calls `cp_channel()` (missing record: `unavail`, receive only, `t3_kv_retry`); `dmr_configure()` sets `cp_lc`,
   both slots, `hear_all`, zero reply windows and `cfg.ts = 1` while `cp_on`; `cp_tap()` consumes all bursts except
   voice/header/terminator when `cpm.state == CP_STATE_CALL`, the burst is on `cpm.call.slot`, and its colour code
   matches; `dmr_call.c` reads FLCO 4/7 FID 0x10 as voice only with `cfg.cp_lc`. Bounds: group address 8 bits, source
   16 bits, private target 24 bits, all from `dmr_lc_t`/LC octets; `k` dropped bursts do not change
   `rx_calls`/`rx_voice_bursts`. Interaction tests: `radioCoreTest.c` `test_t3_cp()` (non-listed grant, followed grant,
   followed-slot voice, other-slot and wrong-CC voice, PTT refusal, return to rest, missing-record retry, dual-watch
   refusal, `radio_cp_usable`/`radio_t3_name`) and `cpPlugTest.c` (kind 5 built, trunked and a group channel).
8. **Linked Capacity Plus explicit site list and roaming (step 3).** Invariant: every stored site list is a set of
   disjoint non-empty slices of the one `<= 8`-repeater pool, `nsites <= CP_SITES = 8`, each site number in `1..15`,
   each site `first >= 1`, `nrep >= 1`, `first + nrep - 1 <= repeaters`. The encoder and `cp_plug_parse` enforce the same
   limits: `encodeBlock` filters invalid/duplicate/overlapping rows and cuts at 8 (validation reports them first),
   `cp_plug_parse` refuses the whole record on a short list, bad number/slice, duplicate number or shared repeater. Connect
  Plus has its own type 7 block (`cn_plug_parse`, dmr-connect-plus.md), refused whole when short or out of range. The
   engine maps a site-local LSN though the active site only, and each neighbour byte seen in a report (high nibble
   site, low nibble rest LSN) selects a listed non-active site at pool repeater `first + local - 1` with local in
   `1..nrep`; a report is looped at most `CP_NEIGHBORS = 6` times and cleared on a successful roam, so one report
   gives at most one roam. Proof: `cpSitePlan` derives slices by index into the capped pool and drops any non-contiguous,
   duplicate or past-cap site, counting `cp_sites_left`; `mode_cp.js` `encodeBlock` writes version 1 for no sites and
   version 2 for sites; `cp_plug.c` checks `used[]` per repeater, unique site numbers, bounds and list length, and
   `cp_ms.c` `site_ok`/`find_site`/`site_lsn_chan`/`roam_try` enforce the mapping, increment `offlist`/`unmapped` and
   never retune outside the active site's slice during hunt. Tests: `cpPlugTest.c` (v1/v2, short list, site 0/16,
   first 0, count 0, past pool, duplicate, overlap, empty list, cfg copy), `cpTest.c` (site-local mapping, offlist,
   unmapped, roam on weak rest and on loss, hunt wrap in slice, no list -> no roaming), `w2wfp.test.mjs` (v2 record
   round trip, version 1 without sites, encode dropping bad rows, site validation codes, editor site table, RR
   multi-site import writes the explicit list and v2 record).
9. **Capacity Plus scan rules and one-engine dispatch (step 3).** Invariant S: kind 5 is never a scan stop or dual-watch
   side; a zone scan from a CP channel visits only conventional stops, with the follower off while a conventional stop is
   tuned, and cancel returns to the origin CP channel and restarts the follower; a CP-only zone scan finds no stop.
   Proof: `scan_listens()` returns false for `parked(ch)` or `codeplug_kind_trunked(ch->kind)`, and `codeplug_kind_trunked(5)`
   is true (`cpPlugTest.c`); `scan_usable()`/`scan_tune_pos()` both filter through `scan_listens()`; `scan_stop(cancel)`
   calls `set_channel` on the origin, which for kind 5 goes through `cp_channel()` and starts `cp_ms_start()`; the
   conventional stop goes through `t3_channel()` and `cp_off()`. Invariant E: `cp_on` and `t3_on` are never both true
   after a dispatch. Proof: `cp_channel()` calls `t3_off()` before `cp_begin()`; `t3_channel()` calls `cp_off()` before
   `t3_begin()`; `t3_start()` calls `cp_off()`; selecting a non-trunk channel calls `cp_off()` and `t3_off()`. Tests:
   `test_cp_scan_one_engine()` in `radioCoreTest.c` checks T3 -> CP, CP zone scan (only conventional stop visited, CP
   off, cancel back on CP), CP -> T3, and `!(cp_on && t3_on)` at each step; `test_t3_cp()` keeps the dual-watch refusal.

10. **Capacity Max import, label and listen-only marker (step 4, beta).** Invariant: every imported Capacity Max
    system has `proto = "dmrt"`, `fields.capacityMax = true`, `x.tx = false`, and option bit 0x2000 set; a standard
    Tier III import has `capmax = false` and no marker. The CPS label contains "Capacity Max (beta)", and `systemTx`
    writes the transmit flag off while the marker is set. Bounds are unchanged: 8 channels and 4 control channels per
    system, 64 talk groups per zone, 100 channels per zone, 16-talkgroup/8-repeater Capacity Plus limits untouched.
    Proof: `trunkProto` classifies the page as `dmrt` and `parseRrSystem` sets `capmax` only when `proto === "dmrt"`
    and the type or voice matches `capacity\s*max`; `importDmrSystem` writes `capacityMax: !!sp.capmax`, forces
    `x.tx = false` and adds `dmr_capmax` when true; `mode_t3.js` maps `capacityMax` to option bit 0x2000, `noTx`
    returns true for it, and `channelmodes.js` `systemTx` clears the header flag; `radio_trunk_cp.c` reads only
    `CP_OPTS | 0x1000 | 0x2000`, adds `T3_OPT_LISTEN_ONLY` for the marker, and `t3_ms.c` `may_send()` rejects both
    bits. No Motorola decoder is added: `t3_csbk_parse` rejects FID 0x10, so opcodes 25/33/34 leave state and grants
    unchanged. Tests: `t3CodeplugTest.c` `test_capmax` (marker kept, listen only with a transmit header flag, unknown
    bit ignored), `t3MsTest.c` `test_capmax` (no talk/request, FID 0x10 opcodes 25/33/34 ignored, standard grant
    followed), `w2wfp.test.mjs` (parse, preview, import marker and note, save/read round trip, update from standard to
    Capacity Max, label and no-transmit rule). Unproven: a real on-air Capacity Max capture.

## 18. Scan lists

Scanning a Kenwood user recognizes, on top of the zone scan ([radio-features.md](radio-features.md) 2): a named list of
channels drawn from any zone, with priority channels, a revert channel for PTT and timing of its own. A radio whose
codeplug names no list scans exactly as it did before.

### 18.1 A scan list, and which list a zone scans

- A **scan list** is a named set of up to 80 channels from any zone and any protocol. A zone scans its own channels
  (the zone scan) or, when the codeplug gives it a list, that list's entries in order.
- **Priority 1**, and optionally **priority 2**, is each None, a channel (of the list or of any zone), or Selected: the
  channel the radio was on when the scan started. A priority channel outside the list still works on the radio (it is
  tuned by number), but the editor reports it as an error: a list that lost the channel its priority names is a
  mistake to fix, not one to write. KPG files do it, so an import shows it as a Problem rather than dropping it.
- The **revert channel** is where PTT transmits during a scan: Selected (the channel the scan started on), Last called
  (the channel of the last call the scan stopped on), Last used, Priority (priority 1), or Selected + Talkback (the
  stop the scan stopped on when it stopped there for a call, the start channel otherwise).
- **Timing**: dwell, dropout delay, look-back and look-back while holding, in ms. 0 dwell and dropout mean the
  radio's own setting (`scan_dwell_ms`, `scan_delay_ms`). 0 look-back means 2000 ms when the list names a priority
  channel (a codeplug that names one means it to be looked at), and no check at all without one. 0 look-back while
  holding means the priority channels are not checked while the scan holds a signal (18.4).
- Each channel's Scan Add (its zone skip flag) holds in a list as in a zone, and a channel that is gone from the
  codeplug is skipped.

### 18.2 The codeplug

Two settings-area keys ([codeplug-settings.md](codeplug-settings.md) 3):

- **0x8012 + n**, n = 0..15: scan list n + 1, a byte string: a 17-byte header, the name (UTF-8, at most 16 bytes, its
  stored length in the header), then the channels, u16 each.
- **0x8022**: byte i is zone i's scan list + 1; 0, or no byte, for a zone that scans its own channels.

| Offset | Bytes | Field |
|---|---|---|
| 0 | 1 | entries |
| 1 | 1 | priority 1 kind: 0 none, 1 a channel, 2 selected |
| 2 | 2 | priority 1 channel |
| 4 | 1 | priority 2 kind |
| 5 | 2 | priority 2 channel |
| 7 | 1 | revert channel: 0 selected, 1 last called, 2 last used, 3 priority, 4 selected + talkback |
| 8 | 2 | dwell ms, 0 = the radio's |
| 10 | 2 | dropout ms, 0 = the radio's |
| 12 | 2 | look-back ms, 0 = 2000 while a priority channel is named |
| 14 | 2 | look-back while holding ms, 0 = never while holding |
| 16 | 1 | the name's stored length |
| 17 | n | the name |
| 17 + n | 2 × entries | the channels |

The editor writes both keys (`desktop/cps/static/js/codeplug/scanlists.js`); a list it removes takes its entry with it, and
zone map bytes after the last zone that names a list are cut. The radio reads a list when a scan starts and its
entries a chunk of 16 at a time (`codeplug_kv_get_at`), so a list is never held whole (18.6).

### 18.3 A scan of a list

A list's entries take the place of zone positions: the sweep, the start's position and the nuisance bitmap are indices
into the list, and the core maps an entry to its channel's number, tuning it in whichever zone holds it. So a stop in
another zone, CANCEL and a nuisance skip work as they do inside a zone.

- The scan starts at the channel it is on when that channel is in the list, else at the list's first entry. A list with
  one entry is nothing to scan, as a zone of one channel is.
- The radio's own priority revisit (`scan_priority`) is off for a list scan: the list's own priority channels replace
  it (18.4).
- The list's dwell and dropout hold over the radio's own settings; its hold time, resume mode and beep stay the
  radio's, so a codeplug still scans the way its owner set the radio up.
- FM, DMR, P25 conventional and NXDN channels mix in one list as they do in a zone ([radio-features.md](radio-features.md)
  2); parked and P25 trunked channels stay out.
- An entry that no zone holds can't be tuned (the radio tunes a channel by its zone position): the sweep passes it over
  for the rest of the scan (`scan_drop_pos`), without counting it as a nuisance skip. Until 2026-11-29 the first sweep
  that reached it ended the scan at once, so a list scan seemed not to start. The Codeplug Editor warns of such an
  entry (`scan_no_zone`).

### 18.4 The look-back check

The radio leaves its stop every look-back interval, in turn for priority 1 and priority 2, and listens on the priority
channel briefly. Two intervals, as a Kenwood has: **look-back A** while the scan searches, and **look-back B** while it
holds a signal - a call being listened to is not cut every A to check a quiet priority channel, and B 0 means the
priority channels are left alone until the call ends. A list that names a priority channel and no A gets 2000 ms.

A check is not a stop: it listens about 100 ms for a carrier, with no probe, so a quiet priority channel costs the scan
little. A carrier there takes the usual path (the probe, then a hold if it is a signal of the channel's own kind). When
nothing is heard the scan goes back to the stop it came from, the sweep where it was, so a check never costs the scan
its place. A paused scan (the monitor) is not moved.

### 18.5 The revert channel

PTT during a scan ends the scan and transmits on the revert channel: the radio goes there first when it isn't the stop
it is on. Selected + Talkback answers on the stop when the scan stopped there for a call, and is Selected while the
scan is still searching. Last used is the same as Last called here: the two differ only where a scan remembers a
channel it was put on without a call, which this engine has no use for, and the byte it would cost is not spent.

### 18.6 The screen, and what it costs

- The status strip shows the list's name where it shows SCAN, and a **P** on a priority channel and on a look-back
  check. A name with no room for it on the strip falls back to SCAN.
- The view carries `scan_list` (the list in use, 0 for none) and `scan_pri`; the debug link and the scan screens read
  them as they read the rest. The list's **name** is not in the view: the strip asks `ui_svc_scan_list_name` for it,
  which reads it from the codeplug once per list (`ui_svc_radio.c`), and a draw with no scan clears what it read.
- RAM, static: **104 bytes**. `radio_sm_t` grows 80: the engine's list state (`scan_t` 36) and the entry chunk read a
  chunk at a time with its index (36, plus 8 of padding). Each of the six copies of `radio_view_t` - the radio core's
  `view`, `shared_view`, the UI's, `ui_svc_view`, `hostlink_view` and dual watch's mixed one - grows 4 bytes for
  `scan_list` and `scan_pri`, 24 together. Measured as the difference of `sizeof` against the branch's base, one
  compiler and flags; the view's name would have cost 20 bytes in each copy, which is why it is not there. Flash is not
  tight.

Tests: `tests/host/radioFeaturesTest.c` (`test_scan_list`: a zone's list, its priority channel's look-back (the short
check, the 2000 ms default, Look-back B while holding), the revert channels, and a list drawn from two zones),
`tests/host/uiFlowTest.c` (the strip's name and P), and `desktop/test/w2wfp.test.mjs` (the editor's round trip and its
Problems).

## 19. Scan, update 20

- **Resume after transmit.** PTT during a zone scan (a list's or the zone's own) pauses it rather than ending it: the
  radio transmits on the revert channel (18.5) or the stop, and the scan starts again by itself once neither PTT nor
  a signal has been heard for the resume time. A reply inside it starts the wait over. Moving the radio (a channel
  or zone step, the VFO, dual watch) or any scan request ends the wait; Back and the scan key end it too, since the UI
  shows the paused scan as scanning (`radio_view_t.scan_resume`). Key 0x8023, seconds, 0-60: 0 PTT ends the scan as
  before, absent 5.
- **Static scan screen.** Key 0x8024: 0 (or absent) static, 1 each channel. Static: while a zone scan searches
  (listen or probe), Home shows the channel the scan started from (its name, zone, frequencies and mode, kept by the
  UI while the radio isn't scanning, `ui_app_scan_view`), with the strip's scan chip; a stop holding a call shows as it
  is. The radio core's view is never changed: the UI's copy is.
- **List or zone, on the radio.** The key function "Scan: list / zone" (`KEYFN_SCAN_MODE` 21, `ACT_SCAN_MODE`) picks
  what the next scan covers: the zone's list (the default) or its own channels. RAM only. A scan running starts
  again with the new choice. It reaches the core as `radio_req_scan_w2(cmd, zone_only)` (RREQ_SCAN's arg2).
- **The pop-up names it.** "Scanning <list>" or "Scanning <zone>" (the zone's list from key 0x8022 through
  `ui_svc_zone_scan_list`), "Scanning this zone" only for a zone without a name.
- **Lighter traffic.** An FM stop without a tone that hears a carrier the squelch hasn't opened on yet probes it for
  250 ms (`RADIO_SCAN_FM_CARRIER_MS`) instead of moving on at once: a weak or just-keyed signal gets the time to open
  the squelch. A new scan list leaves its dwell blank in the editor: the radio's own 150 ms.
- **Editor:** the Scan tab's "Every scan" box (resume, display); the Zone tab's list shows each zone's scan (its list's
  name or Own); undo covers scan lists.

## 20. Contact modes

One contact list serves DMR, NXDN and P25, and an ID means a different station in each. A contact may be marked with
its mode: key 0x8025, two bits a contact (four a byte, low bits first; contact n at bits 2(n-1)): 0 any, 1 DMR,
2 NXDN, 3 P25; cut after the last byte that isn't 0, absent when every contact is any (`codeplug/contactmodes.js`).
The four values fill both bits, so a contact of mode **MDC 1200** (an FM channel's unit ID) is kept in a key of
its own, 0x8043: a byte a contact, 1 for one, trimmed of trailing zeros (`mdc1200.md` 3). The radio reads it
only to keep such a contact out of the digital modes' names.

- **The radio** names a P25 or NXDN call's caller, group and talk target (w2wfp.md 4's names), and a DMR call's caller,
  from a contact of the call's mode with that ID and call type, else from one marked any (`w2_contact_find`). With no
  key at all it searches as before.
- **The editor:** the Contacts tab's Mode column (Any, DMR, NXDN, P25, MDC 1200); the table's filter finds a
  mode's contacts. An MDC unit is 1-65535. An
  NXDN unit is 1-65519 and a group 1-65535, a P25 group 1-65535; the Problems tab says when an ID is out of its mode's
  range. A RadioReference trunked system's talkgroups (17.1) come in as P25 contacts, and an existing group contact is
  reused only when it is the same mode or any.

## 21. Editor tabs, update 20

System/Channel is **Mode/Channel**, Zone/Channel is **Zone**. The raw Zones and Systems tables, which Zone and
Mode/Channel edit as well, show only with "Show advanced tabs" (beside the tabs, remembered in the browser); a tab
in use stays until it is left.

## 22. NXDN through Kenwood repeaters, update 20

- **RTCH direction bit.** A DM-32 on the Repeater (RTCH) frame type now sends LICH direction bit 1, the value this
  firmware's constants call outbound. A Kenwood NXR-810's own output read here as direction 0 ("RTCH in" on the
  diagnosis line), and it ignored the DM-32's RTCH sent with 0, as it would another repeater's output. Tested on the
  repeater (2026-11-27): no difference, the NXR still ignores RTCH from the DM-32. Direct (RDCH) is the setting for
  the NXR-810, and with it the ID passes both ways. The "no ID through the repeater" seen before was the test set-up:
  with the two radios side by side, the one transmitting on the input desensed the other's receiver on the output, so
  neither heard the repeater repeat the other. Radios a room apart see each other's IDs.
- **Fast late entry.** Through a repeater the DM-32 often misses the header and joins late. It used to hold the voice
  until a whole superframe's SACCH had brought the VCALL (320-640 ms, and longer after a SACCH error). Where every call
  of the RAN is played (no group squelch: Use Group IDs off), a late entry now plays its voice at once, taken as clear
  voice of the channel's rate, and the caller's ID fills in when the VCALL arrives; a VCALL that says the call is
  encrypted or scrambled without the key stops it then. A call joined at its header is unchanged. In the engine test
  at 4800 bit/s the voice starts 12 frames (240 ms) sooner.

## 23. NXDN alias transmit (Kenwood format), update 20

Kenwood NXDN radios show the caller's name from an over-the-air alias, a manufacturer's message (PROP_FORM, type
0x3F) with Kenwood's MFID 0x68: `3F 68 82 04 SN a b c d`, SN the segment (1-based) in its high nibble and the segment
count in its low one, four bytes of the alias each. The four segments join to 14 ASCII characters (NUL padded) and
their 16-bit big-endian sum. The format is as published by others who decode it; the segment count, the length and the
placement were checked against DSD-FME logs of an NX-5300 and a dispatch
console. The meaning of `82 04` is not published; it is sent as the radios send it.

- **What the DM-32 sends** (`nxdn_call.c`): in the first superframe, the first two frames' FACCH1 carry the four
  segments (two each, both halves stolen, as a Kenwood's first superframe does), so a receiver has the name at once.
  After that the SACCH superframes alternate: the VCALL, then the next segment, so a late entry still finds a VCALL
  every second superframe (640 ms at most) and the whole alias comes round every eight. The first superframe's two
  frames carry no voice: the call is 160 ms longer for the same speech.
- **Setting**: Radio tab, **NXDN alias** (key 0x8026, up to 14 printable ASCII characters; blank sends none). Sent with
  clear calls only: an alias in the clear would name an encrypted caller. One alias for the radio, every NXDN channel.
- **Receive** (P2.1): the call layer takes each alias segment from a FACCH1 or a superframe's SACCH (`nxdn_alias_take`),
  joins the four and keeps the text when the sum agrees (`nxdn_alias_text`; trailing spaces cut). It is the call's
  `alias` (`nxdn_call_t`, cleared at each call start) and the view's (`radio_nxdn_view_t.alias`). Every display style
  shows it as the caller's name when no contact names the ID; a contact's name comes first.
- **Full rate** (P2.1): a 9600 call whose VCALL gives full rate (EFR, voice option 3) isn't played (the vocoder is half
  rate); the view says so (`full_rate`) and every style shows "Full rate: not played", as it does for an encrypted call.

Tests: `tests/host/nxdnTest.c` testAlias (the block and its sum, the segments, a call's frames and superframes, the
voice whole, the alias received, a bad sum and another maker's message refused, and a call without an alias as before);
`radioCoreTest` (a far radio's alias in the view).

### 23.1 Capturing a maker's messages (lab)

The format above came from others' descriptions. A Kenwood capture (2026-12-15, 9600, Over-the-Air Alias on in KPG
under Unit ID (Own)) confirms it byte for byte: "YELLOW DUCK" came as `3f6882041459454c4c`, `3f688204244f572044`,
`3f6882043455434b00` and `3f6882044400000323` (the sum 0x0323), in the first superframe's FACCH1 and then in every
second SACCH superframe, as the DM-32 sends it. The earlier captures had no alias because the Kenwood's
Over-the-Air Alias was off. To take the format from a real radio, the call layer keeps the
distinct layer 3 messages it hears other than IDLE, raw (`nxdn_msglog_*`, 16 at most, the oldest dropped),
with where each came from (a FACCH1 outside a superframe, one stolen from a superframe, a superframe's SACCH), its
frame's LICH and how often it was heard, and the LICH values that reached the call layer. The debug link's `nxdn_msg`
view section shows them ([debuglink.md](debuglink.md)), and the Support page's report adds them under
`[nxdn messages]` with the NXDN rate and frame counters. A debug link RESET clears them.

The first captures (4800 and 9600) held only a TX_REL: no alias in any message that reached the call layer. Two places
are left, and the capture now covers both:

| Where | Captured |
|---|---|
| A frame the receiver drops though its LICH is clean (a user data channel frame, another channel type) | Each LICH value seen; the first 4 distinct frames whole, 192 symbols as dibits (`nxdn_rawlog_*`, the `nxdn_raw` view section). Kept frames are not played |
| The call header (VCALL) | Each distinct VCALL, in `nxdn_msg` with the rest |

To capture: a DM-32 on the Kenwood's channel (its rate, RAN and group), a Kenwood with its alias set keys up for a few
seconds, then the DM-32 on USB and the Support page's **Download support info**; once at 4800 and once at 9600.

Receive now matches the message type without its two flag bits (F1, F2): a Kenwood that sets either is still read.

## 24. NXDN talk confirmation, update 20

A Kenwood shows that a repeater took its call by a light after PTT is let go. The NXR-810 ends each repeated call
with TX_REL frames that carry the talker's unit ID. The DM-32 now watches for them:

- **Receive** (`nxdn_call.c`): every TX_REL heard, in or out of a call, leaves its source and a count
  (`nxdn_call_rx_t.rel_src`, `rel_count`), shown in the NXDN view (`rel_src`, `rel_seq`, with our `unit_id`).
- **Radio core** (`w2_talk_confirm`): when our NXDN transmission ends, it waits up to 3 s for a release with our unit
  ID. One is a confirmation, shown as 31 says (no tone since then); another talker's release is passed over;
  nothing after the wait counts.
- **Screen**: "Repeater confirmed" as a toast (31: with the RANs, and not in simple mode).
- **Setting**: Radio tab, **NXDN talk confirmation** (key 0x8027): On (the default) or Off (31).
- On simplex nobody sends a release with our ID, so nothing shows: the confirmation means the repeater took the call.

Tests: `tests/host/radioCoreTest.c` test_w2_talk_confirm (ours confirmed, another talker's passed over, none after
the wait), and testAlias's release check.

## 25. NXDN 4800: the transmit queue's margin

Found while chasing a choppy NXDN signal (2026-11-27). At 4800 bit/s the HR_C7000 sends NXDN's 2400
symbols/s as 4800, each symbol twice (`AIR_FIT_RATE_DOUBLED`, [modem-hrc7000.md](modem-hrc7000.md) 10.2). The
transmitter waits for a voice frame the encoder is late with only while the queue holds more than its margin: the
provider's 60 ms lead plus one 30 ms chunk. Below that it sends a silence frame instead
([air-interface.md](air-interface.md) 7).

- **The bug**: `air_session_tx_queued` counted the queue in the modem's symbols (144 a chunk), and the engines added
  one chunk in those too, but the lead was in NXDN's (2400 a second). At 4800 bit/s the transmitter kept 60 ms queued
  ahead of the air instead of 90 ms, so a late voice frame ran it closer to an underrun (an idle slot in the middle of
  the call). 9600 bit/s and P25 are not doubled and were not affected.
- **The fix** (`core/air/air_session.c`): every session count is in the mode's symbols, halved at a doubled rate, and
  the margin is one function, `air_session_tx_lead`, that the NXDN and P25 engines both use.

What to check on the radio: after a call at 4800, the NXDN view's `nxdn.tx_filler` (silence frames sent for late
voice) and `nxdn.tx_underruns` (idle slots). Both 0 on a call that still sounds choppy: the cause is the signal, not
the queue.

Tests: `tests/host/nxdnEngineTest.c` testCall on a provider that doubles the rate as the HR_C7000 does: an encoder
stall leaves the same chunks waiting and the same silence frames as at the plain rate (before the fix: 2 chunks
against 3).

## 26. P25 trunked: talk group scan and the RX group list

A trunked radio can't leave its control channel to visit scan stops: it scans talk groups, following the grants of
any talk group in its list from the control channel (as a Harris or Kenwood trunked radio does). Upstream followed one
talk group (the channel's own) or every one.

- **RX group list** (`radio_p25.c` trunk_params): a trunked channel also follows the group contacts of its RX group
  list (up to `RADIO_P25_TRUNK_GROUPS`, 64; P25 talk groups are 16 bits), always. `RADIO_P25_TRUNK_GROUPS` is
  `CODEPLUG_ZONE_GROUPS_MAX` (64), the talk group limit of a zone: the scan's found list and the follower's group table
  are sized to it, and `tscan_add` refuses past 64.
- **Scan** (`radio_sm.c` tscan_start): Scan on a P25 trunked channel no longer looks for stops. The radio stays on the
  control channel and also follows the talk groups of the zone's channels (or its scan list's entries) that are
  channels of the same trunked system, skipping those marked Scan Skip. The view shows a zone scan holding the channel.
  Scan again (or Stop), another channel, the VFO or the engine stopping ends it, and the channel's own talk groups stay.
- Conventional channels in the zone or list aren't visited while scanning a trunked system: one receiver can't watch
  both.

Tests: `tests/host/radioCoreTest.c` test_p25_trunk_scan (another channel's talk group not followed, then followed while
scanning, a talk group outside the zone never, stop and channel change end it, the RX group list's followed) and
test_p25_trunk_scan_zone64 (a zone of 64 talk groups and 36 conventional channels: the 64th talk group is followed,
tables stay in bounds, the whole zone loads and its last conventional channel tunes).

## 27. P25 trunked: the reply on the same voice channel

Seen on a county P25 system: a call heard, its reply missed. After a call's terminator the follower went back
to the control channel at once, and for 1.5 s skipped the grant updates of that channel and talk group, so as not to
rejoin a call that had ended. A site that keeps the channel for the group (message trunking, hang time) carries the
reply on the same channel and announces it only with those updates: a quick reply was missed, or joined late.

- **The fix** (`p25_follow.c`): a group call's simple terminator (TDU) no longer leaves the channel. The follower waits
  there for the reply (voice again: it plays) for up to `P25_FOLLOW_REPLY_HANG_MS` (1.5 s). The site's release (TDULC)
  ends the wait at once, as do PTT and the limits as before. A unit to unit call leaves on its terminator, as before.
- The cost: while waiting, grants of other talk groups on the control channel are missed (at most 1.5 s, and only
  right after a call), as on a trunked radio's hang.

Tests: `tests/host/p25TrunkTest.c` testReplyWait; `radioCoreTest.c` test_p25_trunk (the reply heard with no new grant;
back after the wait).

## 28. Contacts of a trunked system

A trunked system's talk groups and units use their own IDs, which a conventional channel or another system can use for
something else. A contact can now belong to one trunked system:

- **Key 0x8028**: byte n-1 is contact n's system number (1-255), 0 none.
- **Radio** (`w2_contact_find`): a contact of a trunked system names only that system's calls (on its channels); on
  them its contacts come before the others of the same ID. A conventional call never takes a trunked system's name.
- **Editor**: the Contacts tab's **Trunked system** column (Conventional or a system; bulk edit sets many), and
  the **EZ Importer…**, the RadioReference import. Talkgroups imported for a trunked system (a system page, or a
  table with a system picked) become that system's contacts, apart from a conventional contact of the same ID. With
  "Also make a receive-only channel for each talkgroup" off, they are the system's contacts only.

Tests: `desktop/test/w2wfp.test.mjs` (an import ties the talkgroups, a conventional contact of the same ID left alone, the
key's round trip, contacts only); `radioCoreTest.c` (a trunked contact doesn't name a conventional call).

## 29. P25 trunked: a short look on the updates of a call just left

Seen parked on one talk group: parts of a conversation missed. A site that gives each transmission its own grant
often gives the reply the same voice channel. The radio, back on the control channel after the terminator, can miss
the reply's grant while it retunes, and then hears only its updates. Those were skipped for 1.5 s (27), so the reply
was joined late or not at all.

- **Look** (`p25_follow.c` consider): within the 1.5 s, a clear group call's update for the channel and talk group
  just left tunes the channel for `P25_FOLLOW_PROBE_MS` (400 ms) instead of being skipped. Voice there (HDU, LDU)
  keeps the radio on the call.
- **Nothing there**: no voice, a terminator, or another group's call brings it back (`LEAVE_PROBE`), and the 1.5 s
  starts again. The next look comes no sooner than `P25_FOLLOW_PROBE_GAP_MS` (300 ms) later, so the updates of a call
  that really ended cost at most about half the control channel's time while they last.
- Unchanged: an encrypted call's grants and updates, and the grants of our own call, are still skipped.

Tests: `p25TrunkTest.c` testFollowHand (an update after the terminator: a look, back on nothing, the next skipped
for the gap, a later look finds the reply).

## 30. Display styles: Tactical and Modern, Bright mode and Dark mode (update 22)

Home can look like a one-channel radio of another kind. **Standard** is Home as before, untouched. **Tactical** is a
manpack LCD style: one ink on one background, short labels, boxes and inverted blocks, the channel name large, upper
case and spaced out. **Modern** is a public-safety portable style: centered, bold, an event banner while something
happens. Each style has a full layout and a simple mode layout (section 4's rules: no frequency, protocol, NAC, RAN,
talkgroup or tone). The VFO, typed entry, APRS and hotspot keep the standard Home. `CONFIG_W2_STYLES`
([build-config.md](../build-config.md)), on in the W2WFP build.

What Standard's Home says about a call or a system, both styles say too (`ui_w2_facts_t.note`): a call heard but not
played ("Encrypted: not played", "Other TG: not played") under the caller, boxed on Tactical and
in the banner's colors on Modern, in full and simple mode; a trunked P25 channel's state between calls ("Finding
system", "Control channel", "Following TG 201", "Registering", "Denied") under the info line, or in its place in simple
mode, as Standard's talk line words it.

`CONFIG_W2_STYLE_STANDARD=n` builds without Standard: Settings > Display > Display style holds Tactical and Modern only,
and a codeplug, the CPS or the radio's last setting asking for Standard gets Tactical, which is written back to the
codeplug's key so the CPS reads Tactical. Nothing on the radio brings Standard back.

**Bright mode and Dark mode** are the Light and Dark color themes (Settings > Display > Theme): a style brings its own
colors for each. High contrast and Night (red) keep the standard Home. Night mode (section 15) tints whatever is drawn,
so Tactical in Dark mode with green night mode is the NVG look.

| Style | Bright mode | Dark mode |
|---|---|---|
| Tactical | ink #173404 on #B4B2A9 | ink #5DCAA5 on #04342C (no white) |
| Modern | black on white; bars and battery #3B6D11 | white on black; bars and battery #97C459 |

Modern's banners: receive #EF9F27 with #412402 text (RX, the caller under it), emergency #E24B4A with white text
(EMERGENCY, the caller), transmit #2F6FD0 with white text (TX, where PTT goes; simple mode: our ID), scan #5F5E5A with
white text (SCAN and the scan list's name). Each says its word: color is never the only sign.

**Layouts.**

| | Tactical | Modern |
|---|---|---|
| Status row | PT in an inverted block, the power boxed (D for the channel's default level, else L, M or H: which part of the power range it sits in), SQ, BAT nn% (inverted when low) | a tower and four bars, the clock, the battery (filled red when low) |
| Under it | a rule; PRESET nn (the channel's place in the zone) and the protocol (full mode) | a rule; the icons that apply: scan, key lock, the power boxed (D, L, M, H), GPS fix |
| Middle | the zone, the channel large | the channel large, the zone under it |
| Info | a rule, then: idle, the channel's identity (P25 NAC and TG, NXDN RAN and GRP, DMR CC, TS and TG, FM PL/DPL or CSQ); RX, TX, EMER or SCAN in an inverted block with the caller, our ID or the list; RX the signal in four boxes, TX the power; the talkgroup under it (full mode) | the banner, only while something happens, and who under it; the talkgroup under the caller (full mode) |

Simple mode drops PRESET, the protocol and the identity line; at idle Tactical's info line is blank. The received
emergency screen draws Home in the style with its EMER line or EMERGENCY banner and keeps "OK acknowledge  Back hide" small
at the foot, since it waits for OK. The other overlays (the low battery warning, message banners, toasts other than the
style's own) are the standard ones.

**Clock.** Modern's clock is GPS time (the radio keeps no other clock: its RTC has no driver), shown only while the GPS
runs and has given a time, never 00:00. Key 0x802B (int, -12..14, absent 0) is the hours from UTC in standard time;
daylight saving follows the rule in the Home extras' bits 4-5 (42).

**Home extras** (key 0x802C, enum bits, absent 0): bit 0 Modern's last caller at idle ("LAST: Engine 4", the name or
ID of the last call heard), bit 1 Modern's protocol line in full mode ("P25  TG 101  NAC 293"), bit 2 Tactical's last
caller at idle in simple mode.

**The Bright / Dark mode key.** A key function, Bright / Dark mode (`KEYFN_BRIGHT_DARK` 22, `ACT_BRIGHT_DARK`), on a
press or a hold, last in the radio's key menus. It switches the theme between Light and Dark (from High contrast or
Night red it goes to Dark), saves it as Settings > Display > Theme does, and shows "Bright mode" or "Dark mode" as a toast
in the style's look. It works with the keys locked, as night mode does.

**Keys.** 0x8029 style (enum, 0 Standard, 1 Tactical, 2 Modern; absent Standard) and 0x802A mode (enum, 0 Bright mode, 1
Dark mode; absent: the radio's theme). The style, the offset and the extras are taken whenever a codeplug lands, as
section 4's keys are. The mode is the theme the key toggles, so it is taken only when it changes from the value last
seen: the load at power up notes it, a written codeplug with another mode sets the theme, the same codeplug again
leaves the key's choice. Firmware without the build keeps the keys and ignores them.

**Editor.** The Radio tab: Display style, Mode (Bright mode, Dark mode), Clock (hours from UTC), Home extras, and the
Buttons list's Bright / Dark mode. Picking a style or a mode puts Bright / Dark mode on SK2's press when that press is
Default or Nothing and no key has it yet (Night mode stays on SK2's hold).

**What it costs.** Flash about 5.4 KB with the switch on; static RAM 8 bytes (the UI state's style and offset, the
keys' copies); off, the image is as before. A frame uses at most 12 of the panel's 16 palette entries (Modern's busiest
screen with the low battery warning over it). Code: `core/ui/ui_w2_styles.c`, `ui_w2_facts` in `ui_screens.c`, the keys
in `ui_svc_storage.c` `w2_ui_keys`.

Tests: `tests/host/uiFlowTest.c` (the W2 flows: each style's Home, its call, transmit, scan and emergency, the clock with
and without GPS time, high contrast's fallback, the key in each direction and locked), `radioCoreTest.c`
`test_w2_style_keys` (the keys, out of range, the mode taken only when it changes), `keyassignTest.c` (the function's
value), `desktop/test/w2wfp.test.mjs` (the keys' round trip, the function's place). The simulator's tokens: `style:`,
`utcoff:`, `w2opt:`, `w2toast:`, `night:`, `zonename:`, `p25ch:`, `nxdnch:`, `brightdarkkey`; `uiSim --batch` draws a
list of scripts to PNGs and one contact sheet.
### 30.1 A short screen (160x128 class)

The layouts above are drawn for a 240x320 panel. On a screen under `UI_TALL_PX` (200 px) high, such as the DM-1701's
160x120 view, the same parts stack from the fonts' heights instead of sitting at fixed rows. Nothing is dropped from
Tactical; Modern leaves out its protocol line extra (bit 1 of 0x802C) and draws the zone, the banner and who under it in
the small font, its battery 24x11. The status strip and title row on other screens stay the standard merged ones (the
menus still take the style's colors, section 33). `CONFIG_W2_STYLES` and `CONFIG_W2_AUDIO` are on in the DM-1701's
defaults (`boards/dm1701/config.mk`); its image is 720,612 B of 720 KB with them.

| | Tactical | Modern |
|---|---|---|
| Status row | as above, a 3 px gap | the tower and bars, the clock, a 24x11 battery; a 1 px rule |
| Then | PRESET and the protocol, the zone, the channel large, a rule, the info line and the talkgroup under it | the icons, the channel large, the zone (dim), the banner in the small font, who and the talkgroup |

Tests: `uiFlowTest.c` `flows_w2_short` (each style at rest, in a call, transmitting and in a received emergency on
160x120, every line wholly on the screen: the simulator's `onscreen=` check).

## 31. NXDN talk confirmation: the light, no tone

A tone when the repeater confirms is not wanted. The confirmation is now a light, as on a Kenwood:

- **LED** (`led_signals`): the green LED flashes green, dark, green, `RADIO_LED_CONF_STEP_MS` (150 ms) each, unless
  the radio transmits.
- **Screen**: outside simple mode, the toast also gives the RANs: "Repeater confirmed: TX RAN 60, RX RAN 30" (the
  channel's transmit RAN, and the RAN of the release heard). In simple mode (key 0x8004 = 1) the LED alone: the
  radio doesn't count the confirmation (`w2_conf_led_only`), so no toast.
- **No tone**, whatever the setting. Key 0x8027: 0 off, any other value on; 2 (the former "screen and tone") is on.
  The CPS offers On and Off and shows a stored 2 as On.

Tests: `radioCoreTest.c` test_w2_talk_confirm (the LED and no tone; simple mode, the LED only; off, no wait).

## 32. P25 trunked scan: the title says which talk group is heard

A trunked talk group scan runs on one channel and follows the talk groups of the zone's (or the scan list's) channels
of the same system (26). The screen showed that channel's name and the caller's ID only, so a call on another
channel's talk group looked like the channel the scan runs on.

- **Radio core** (`w2_dst_names`, `tscan_name`): when a call's group changes during the scan, the scan's channel with
  that talk group is found; its name goes to `radio_view_t.air_dst_chan` (empty when it is the channel the scan runs
  on), and its contact's name names the group.
- **Screens** (`ui_title`): while that group is heard, Home's title is that channel's name: the standard and simple
  Homes, the large text Home, Tactical and Modern. Between calls it goes back to the channel the scan runs on.
- Off scan, a call on the channel's own talk group is named by the channel's contact first, so two contacts with
  one ID can't name it differently.
- **Modern shows the mode** (30): the protocol ("P25", "DMR", "NXDN", "FM") beside the power box on its top row, as
  Tactical shows it on its preset row.
- **Long names** (30): Modern scales its channel name, zone and caller down a font (large, medium, small) to show them
  whole; Tactical spaces its letters closer, then uses the medium font. Only a name too long for all of them is cut.

Tests: `radioCoreTest.c` test_p25_trunk_scan (the heard group's channel named, the scan's own not).

## 33. Display styles: the menus follow

A style (30) drew only Home; the menus kept the standard look. Now every screen takes the style while the theme is
Bright mode or Dark mode (high contrast and night red keep their own):

- **Tactical** (`ui_w2_style_colors`): the style's one ink on its background everywhere. The selection, the status
  strip and the pills are inverted (background on ink), and text is drawn in capitals (`gfx_text_upper`: a-z as A-Z;
  widths don't change). What the colors meant (TX red, RX green, warnings) the words still say (P5).
- **Modern**: the theme's colors, with Modern's blue for the selection and for transmitting (red stays the
  emergency's), and the selection a rounded bar.
- Standard: unchanged.
- **How**: `ui_style_set` (UI_SET_W2_STYLE) keeps the style and sets the theme again; `ui_theme_set` ends with the
  style's colors, so the accent, the theme and the style always agree.

**The strip, the title and the soft keys (update, 2026-11-30).** The colors alone left every screen's top and foot the
standard ones. Now, on a color display at least 200 px high (`UI_TALL_PX`), in the same heights as the standard strip
and title row, so every list keeps its rows (`ui_w2_style_top`, `ui_draw_hint`):

| | Tactical | Modern |
|---|---|---|
| Status strip | PT inverted (or the state: TX, RX, NO TX, SCAN), the power boxed, the mode; BAT nn% right, inverted when low | the tower and bars, the state as a chip in its banner color (TX blue, RX amber, NO TX red, SCAN gray), the clock in the middle with GPS time, the key lock and the battery right |
| Title row | the title in the ink, a 2 px rule under it | the title centered on the header band |
| Lists | as standard, inverted selection | rows 8 px taller, a rule under each, the text inset, no shortcut digit (the digit keys still work), a chevron on rows that open more; a flat blue selection |
| Hints | an inverted bar | Modern's blue bar, white text; the two groups centered in its halves when they fit |

Modern's strip and title sit on a dark slate header band (#1C2733, white on it) in both modes: a public-safety
portable's look (Will chose it, 2026-11-30). Its lists show about 8 rows on the 240x320 panel instead of 12. Both bars
set the Back group apart with a rule. The strip leaves out what the standard one shows beside these (the
unread count, GPS, the scan list's name, MON, DUAL, IP): the style's Home shows its own facts.

**Set on the radio.** Settings > Display > Display style (Standard, Tactical, Modern), after the standard rows so they
keep their places. A change is written back to key 0x8029 by a storage job (`style_write_job`), so the CPS reads it and
a power cycle keeps it; a codeplug landing sets the value it holds and writes nothing (an absent or out-of-range key
reads as Standard). Color displays only. Cost: the row and the job, a few hundred bytes of flash, one byte of RAM.

Tests: `uiFlowTest.c` (Tactical's and Modern's menu and settings screens open in the style; Tactical's strip; Modern's
RX chip; the style set from Settings > Display; the layout check covers them), `radioCoreTest.c` `test_w2_style_keys`
(a style set on the radio is written once; a codeplug's own, out of range included, never is).


## 34. RadioWorks Firmware: its name, and the CPS ships it

The firmware is released as **RadioWorks Firmware**, built on RadioFoundry. The CPS carries the firmware it was built
with, so Install and Update need no build service and no custom build.

- **Name on the radio** (`W2_PRODUCT`, `W2_PRODUCT_SHORT` in `core/config.h`): About says "Firmware: RadioWorks
  Firmware" and "Based on: RadioFoundry"; the start screen's foot and word say RadioWorks. The license line keeps
  RadioFoundry's copyright, as MIT asks. What tools and the flasher recognize the firmware by (the host link's
  description, the image's marker) is unchanged.
- **Support line** (`W2_SUPPORT_URL`): About's "Support the project:" line, left out while it is empty.
- **The shipped firmware** (`.github/workflows/w2wfp-dm32.yml`): the firmware job builds `rfoundry_dm32.bin` and
  `rfoundry_dm36.bin`; the desktop-app job takes the release images as `desktop/cps/static/firmware/radioworks_dm32.bin`
  and `radioworks_dm36.bin` (on an existing tag release it reuses the release's exact asset bytes, so moving the tag
  does not change them; a tag without a release uses the freshly built images) and writes
  `desktop/cps/static/firmware/bundled.json` with `tools/w2wfp/bundle_firmware.py --version ... --git ... --image
  dm32=... --image dm36=...`: format `rfoundry-bundled/1`, name, version from `git describe`, commit, and `images` with
  one record per board (`board`, `image`, `size`, `sha256`). The images are not committed (`.gitignore`). The release
  job publishes both images as `radioworks_dm32.bin` and `radioworks_dm36.bin`.
- **Flasher** (`desktop/cps/static/js/flasher/app.js`, `bundled.js`): `bundledFor` reads `bundled.json` once and
  `bundledRecord` picks the entry for the selected radio's board. The radio step lists the radios with a bundled image
  (DM-32UV first, then DM-36; the editor-only DM-1701 is not offered). For the picked radio the build step defaults to
  the bundled full image and has nothing to choose ("This program comes with RadioWorks Firmware ... Select Next");
  `requestBuild` (Install and Update) loads the shipped image for that board, checks the record's board, size and
  SHA-256 and the board's checks (`verify`), instead of asking the build service. A version link, or "Use my own
  firmware build", still works as before.
- **Selection safety** (`app.js`, `c7000ui.js`): `Detect Radio` probes a connected radio running RadioWorks and selects
  the matching radio card when the model answers; if it cannot tell, the user must pick one of the two cards. A stock
  radio is identified when the c7000 connect step reads its bootloader ID (`BFUV32-V2` for dm32, `BFUV36-V1` for dm36)
  or a RadioFoundry probe answers. A reported model that differs from the picked radio stops with `flash.err.wrong_board`
  or `flash.c7.connect.wrong_radio` and writes nothing; the write step rechecks the session model. If the model cannot
  be read at all, the explicit user pick stands and the image is still checked by `verify`.
- **Packages**: `desktop/package.json` packs `app/**/*`, so both images and `bundled.json` are in the Setup EXE, the
  Portable EXE and both DMGs; the workflow checks both images in the app hand-off before packaging.
- **Releases**: a version tag (`v*` or `P*`) runs the workflow and publishes a GitHub release with `radioworks_dm32.bin`,
  `radioworks_dm36.bin`, the Setup and Portable EXEs and the arm64 and x64 DMGs; the release notes say the CPS carries
  firmware for both radios and the user selects the radio.

Tests: `desktop/test/buildfit.test.mjs` (the shipped firmware's failure shows like a build's); `desktop/test/updater.test.mjs`
(release parsing, version compare, offline behavior, settings), `desktop/test/updatenotice.test.mjs` (probe and notice
wording) and `desktop/test/donate.test.mjs` (the link and the thank-you state machine); `tools/w2wfp/bundle_firmware.py`
is run by the workflow.

**The public page** (34, continued): `README.md` is RadioWorks' front page (what it does, how to install and update,
legal notes, the Ko-fi link and RadioFoundry's credit), with screenshots in `docs/w2wfp/img`; the original front page
is `README.radiofoundry.md` (`tools/registry_docs.py` keeps its radio table there). Ko-fi (`ko-fi.com/w2wfp`) is on the
radio's About page (`W2_SUPPORT_URL`), every CPS page's header and footer (`SUPPORT_URL` in
`desktop/buildlib/build.py`), GitHub's Sponsor button (`.github/FUNDING.yml`) and the issue chooser. The CPS's links
point at `github.com/w2wfp/radioworks` (`desktop/build_app.py` DEFAULT_REPO). There is no web site, no web CPS and no web
flasher, and no GitHub Pages site: the CPS is only the desktop program for the user's computer (`tools/w2wfp/check_no_web.py`).

## 35. The desktop CPS as RadioWorks'

The CPS program (Electron, `desktop/main.js`) wraps the app pages built from `desktop/cps/` and `desktop/buildlib/`:

- **Pages**: the Codeplug Editor (`/codeplug/index.html`), the flasher (`/flash/index.html`), Tools
  (`/tools/index.html`), Support and FAQ (`/support/`), and the manual (`/docs/`). There is no home page, radio
  catalogue or screenshots page.
- **Navigation**: Download (the latest release), Install, Codeplug, Docs, Tools, Support.
- **Update notice and post-flash thank-you**: see section 6 (`updater.js`, `settings.js`, `updatenotice.js`,
  `flasher/donate.js`); the notice is on every page through `site.js`, and the thank-you is only in the flasher's
  done views after a successful firmware write.
- **Name**: the text says RadioWorks where it named the product (every language). The footer says "RadioWorks
  is MIT licensed, built on RadioFoundry"; RadioFoundry's community card is replaced by Ko-fi's.

## 36. Audio: mic and receive sensitivity, EQ styles

From user feedback: Mic sensitivity, Receive sensitivity and EQ, on the radio (Settings > Audio) and in the Codeplug
Editor (Radio tab, Audio). The EQ and the receive sensitivity gate are behind `CONFIG_W2_AUDIO` (on in the W2WFP build;
[build-config.md](../build-config.md)); Mic sensitivity is always built.

### 36.1 Settings > Audio

A settings group of its own, before Advanced (which stays last, so the groups before it keep their keys). Mic gain, Mic
AGC and Mic noise reduction moved here from Talk & listen.

| Row | Values | Stored (`settings_t`) |
|---|---|---|
| Mic sensitivity | Low, Medium, High | `w2_audio[0]` bits 0-1: 0 Medium, 1 Low, 2 High |
| Mic gain | 0-10 | `mic_gain` (as before) |
| Mic AGC, Mic noise reduction | on / off | `accent` bits 6-7 (as before) |
| Mic EQ | Flat, Clear voice, Bright, Bass boost, Warm, Low cut | `w2_audio[1]` bits 0-2 |
| Speaker EQ | the same | `w2_audio[0]` bits 4-6 |
| Receive sensitivity | Normal, Medium, Low, Local | `w2_audio[0]` bits 2-3 |

`w2_audio` was `reserved11`: an older record reads Medium, Normal and Flat, so a radio behaves as before until set.

### 36.2 Mic sensitivity and Mic gain

The microphone level in dB is Mic gain's offset (2 dB a step around 5, -10..+10) plus Mic sensitivity's (Low -6, High
+6): -16..+16 dB (`radio/mic_gain.c`). A board with `hal_radio_t.mic_gain` gets the sum; otherwise the DMR / NXDN and
P25 voice paths scale the microphone samples by it, with saturation, before the vocoder (`ambeVoiceSetMicGainDb`,
`p25VoiceSetMicGainDb`). Medium sends the step as before. With Mic AGC on, the step is 5 as before; the sensitivity
still adds. On a board without the hook, FM's microphone level is the chip's and doesn't change.

### 36.4 Mic gain for a mode of its own

From a user's report: "the biggest issue I see with P25 is low audio reports." One gain for the whole radio cannot fix
that — raising it for P25 raises FM, DMR and NXDN with it, and those were fine.

So the microphone gain also has a value a mode: **Mic gain FM**, **Mic gain DMR**, **Mic gain NXDN** and **Mic gain
P25**, each 0-10 as Mic gain is (2 dB a step, 5 the board's level). Unset, a mode sends the radio's **Mic gain**, so a
radio that never sets them behaves as it did. They are in the CPS (Radio tab, Audio) and on the radio (Settings >
Audio), stored in the codeplug's settings area as 0x803F..0x8042 and in `settings_t.mic_gain_fm` … `_p25` (appended, so
an older record reads them unset).

Applied where it matters: every keying goes through `radio_sm.c`'s `key_tx`, which tells `radio/mic_gain.c` the mode of
the channel about to transmit (`radio_mic_gain_use`). That mode's step — with Mic sensitivity's offset, and the
vocoder's AGC still holding DMR and NXDN at the board's level while it is on — is what the transmission sends. A board
with `hal_radio_t.mic_gain` takes it as its own gain, which covers FM; DMR, NXDN and P25 scale the microphone samples
before the vocoder (`ambeVoiceSetMicGain`, `p25VoiceSetMicGain`). On a board without the hook — the DM-32 is one —
FM's microphone level is the chip's and does not change, so the FM row is shown as "Mic gain: not in this build".

DMR and NXDN are the same encoder, so their two values are told apart by which mode is keying: the last keying before a
transmission sets the one it uses. Two digital modes never transmit at once.

### 36.3 EQ styles

Two shelving filters at 8 kHz, a low shelf at 400 Hz and a high shelf at 2 kHz (the RBJ cookbook's, slope 1), in
fixed point (Q12 coefficients, direct form I, 16-bit state; `radio/voice_audio.c`). A style is a pair of shelf gains:

| Style | Lows | Highs | For |
|---|---|---|---|
| Flat | 0 | 0 | the voice as decoded (no filter runs) |
| Clear voice | -4 dB | +4 dB | speech over noise: a truck, a fire scene |
| Bright | 0 | +6 dB | a muffled speaker or a hard of hearing listener |
| Bass boost | +6 dB | 0 | a fuller sound in a quiet room |
| Warm | +3 dB | -3 dB | harsh or hissy audio |
| Low cut | -8 dB | 0 | hum, wind, engine rumble |

Speaker EQ runs on each 20 ms block the DMR / NXDN (`ambeVoice`) and P25 (`p25Voice`) decoders give the speaker, before
the tone mixer, so beeps keep their sound. Mic EQ runs on the microphone block after the gain, before the vocoder.
Boosts saturate rather than wrap. FM audio stays inside the radio's chip and is not changed (a later step: FM through
the processor).

### 36.4 Receive sensitivity

The weakest signal that opens the speaker: Normal (no limit, as before), Medium (-115 dBm), Low (-107 dBm), Local
(-97 dBm), roughly S2, S4 and S7 (`rx_sens_floor_dbm`; `radio_settings_t.rx_sens`).

- **FM**: with the squelch set (not 0), a carrier under the level doesn't open it. Once open, the squelch's own hold
  decides when it closes, so a fade doesn't chop a call.
- **DMR, P25, NXDN**: a call is judged by its level when it starts to play (`rx_sens_gate`). Under the level, its voice
  plays as silence to the end of the call (`voice_audio_gate`); the screen and the green LED still show it. A DMR
  call's level at its start is the last call's, held, so with a level set its voice waits as silence until the level
  moves or `RADIO_RX_SENS_WAIT_MS` (400 ms) passes. P25 and NXDN use the receiver's level of the moment.
- It is a squelch on signal strength, not an attenuator: a strong signal nearby still desenses the receiver as before.

### 36.5 The Codeplug Editor

Radio tab, Audio: the five settings, keys 0x802D-0x8031 ([codeplug-settings.md](codeplug-settings.md)). Not set leaves
the radio's own. The radio sets them too, so a codeplug value is taken only when it changes from the one last seen (as
the display mode, 30): the load at power up only notes it, and a change made on the radio outlives a power cycle and a
write of the same codeplug. Mic AGC and noise reduction stay radio settings.

Tests: `tests/host/voiceAudioTest.c` (each style's gain at 150 Hz, 1 kHz and 3.4 kHz on both paths, saturation, the
gate, the floors), `micGainTest.c` (sensitivity plus gain), `radioFeaturesTest.c` test_rx_sens (FM),
`radioCoreTest.c` test_dmr_rx (a weak and a strong DMR call with Local), `uiFlowTest.c` (the Audio group),
`desktop/test/w2wfp.test.mjs` (the keys round-trip).

## 37. Talkgroups and Contacts: folders

The Codeplug Editor splits the contact table into two tabs. **Talkgroups** shows the group and all call contacts
(what a channel calls and listens to); **Contacts** shows the private ones (radios). The table itself stays one table
in the codeplug, as the radio and every other tool read it; it is still there as an advanced tab (Contact table).

### 37.1 The tree

Each tab is a tree: **Conventional** and **Trunked**, then folders. In Trunked each trunked system (from Mode/Channel)
is a folder. An NXDN conventional system (its channels link to a system record, kind 4) is a folder under
**Conventional**, after the groups: it isn't trunked. Inside either, an entry is a **group** (a folder of talkgroups or radios, named, e.g. "MHB") or a
**single** talkgroup or radio.

| Selected | The right side |
|---|---|
| Conventional, or a trunked system | New: a single entry or a group, made there |
| A group | Its name, mode (conventional only); for talkgroups, the systems it serves (37.4); for radios, the zones for all (37.5). Its members in a table (number, name, the zones for radios, what uses each talkgroup), Add a range (talkgroups, up to 100 at a time), Delete the group (its members go too; Undo brings them back), and New, which adds to the group |
| A single entry | Name, number, mode (a conventional single only), the zones for a radio, the group it is in (None: single), Delete |

**MDC-1200** is the third entry under the tree, after Conventional and Trunked (`mdc1200.md` 2): the radio's own MDC ID,
the sidetone and the ID list, an ID per unit, typed in regular decimal. An MDC unit is not in the radios tree and MDC
1200 is not offered as a contact's mode.

Above the tree, **Select all** ticks every entry the tab lists (a closed group's entries too, its rows not drawn), and
**Delete selected (n)** deletes the ticked ones: a row's box ticks it, several go in one step, one Undo brings them all
back, and a channel or RX list that named one loses it, as a single Delete does. A long list from an importer (28) is
cleared this way; a whole group at once is still its own Delete.

A group gives its members its mode and trunked system. A talkgroup has no timeslot: the channel's timeslot decides
(39 for a channel that finds its own), and the editor drops a stock CPS timeslot override from a talkgroup (cleared in
the image on the next write). A number is checked against the mode's range (contactmodes.js `ID_RANGES`): DMR talkgroups and unit IDs 1-16,777,215, P25 talkgroups 1-65,535 and unit
IDs 1-16,777,215, NXDN groups 1-65,535 and units 1-65,519. The radio still names a call from every contact as before
(20, 28).

### 37.2 Stored

In the settings area, never in the contact records (a codeplug read by another tool shows the same contacts):

| Key | What |
|---|---|
| 0x8034 | The folders: a count, then per folder flags (bit 0 radios, else talkgroups; bits 1-2 the mode, 0 any, 1 DMR, 2 NXDN, 3 P25; bit 3 a talkgroup list the Trunked section holds before a system is chosen for it, bit 4 unused, written 0), the trunked system's number (0 none), the name's length and its UTF-8 bytes (16 at most). 100 folders at most |
| 0x8035 | Byte n-1: contact n's folder + 1, 0 none (a single) |
| 0x8036 | Byte n-1: radio contact n's first zone + 1, 0 none |
| 0x8037 | Byte n-1: channel n's contact list (a radios folder + 1) in bits 0-6, bit 7 private calls from it |
| 0x803A | Per folder in order: a count, then the Mode/Channel systems it serves, each as its index + 1 (37.4) |
| 0x803B | Per radio with zones: its contact number (u16 LE), a count, then each zone's index + 1 (37.5) |

Each is cut after its last byte that isn't 0 and absent when none is used. An older codeplug has none of them: every
talkgroup and radio is a single in Conventional, or in its system where 0x8028 names one.

### 37.3 A channel's contact list

Mode/Channel shows, for the personality selected, **Contact list** (a group of radios, or None) and **Private calls
from this list**. Stored in 0x8037. The radio doesn't read it yet: it names calls from every contact as before, and its
private call picker is unchanged. Reading it (the picker offering the channel's list, with MDC IDs later) is the next
step.

### 37.4 A talkgroup group's systems

A talkgroup group (conventional) names the Mode/Channel systems it serves, as checkboxes: the conventional systems
that carry the group's mode (DMR, NXDN or P25 ones, and Mixed; FM systems carry no talkgroups). Stored in 0x803A.

A channel's **TX Contact** list (the Channels grid and form) then offers:

1. Contacts of the channel's own mode (a DMR channel's DMR and any-mode contacts, a P25 or NXDN personality's own) and
   of its own trunked system (none for a conventional channel).
2. Of those, when groups serve the channel's system, only their talkgroups. A Mixed system's DMR channel so sees its
   DMR groups, and its NXDN channel its NXDN groups.
3. The channel's own contact, if it isn't one of them, and last **Show all N contacts**, which lists every contact
   (in the form until it closes, in the grid until the page reloads).

A system no group serves offers the whole of step 1, as before.

### 37.5 A radio in several zones

A radio contact has any number of zones: a fold of checkboxes in its row, on its own page and, for a group, **Zones for
all** (the zones every member has: ticking one adds it to all, clearing one takes it from all). Stored in 0x803B;
0x8036 keeps each radio's first zone. Model: `c.zones`, a list of zone objects.


## 38. Tactical's clock, Zulu time, contact colors

**Tactical's clock.** Tactical's Home shows the clock where SQ stood, and its status strip on the other screens shows it
in the middle (moved right of the mode when they would touch). As Modern's, it is GPS time, shown only while the GPS
runs and has given a time; without one Home shows SQ as before.

**Zulu.** Bit 3 of the Home extras key (0x802C) shows the clock in UTC, written as the military do ("1432Z"), on both
styles, whatever the hours from UTC (0x802B). Clear: local time, "09:32". The editor's Radio tab: **Clock time**, Local
or Zulu, beside the hours from UTC; the extras select keeps bits 0-2 and this one bit 3.

**Contact colors.** On the Modern style a received call's RX band (and the RX chip of the other screens' strip) takes a
color given in the editor: the caller's, else the talkgroup's (or the radio called's). None: Modern's amber. An
emergency stays red whatever the color; Tactical stays one ink. The text on the band is black or white by the color's
luma, and the band still says RX, so the color is never the only sign.

| | |
|---|---|
| Colors | 1-14: yellow, orange, pink, magenta, purple, indigo, sky, cyan, teal, green, lime, brown, gray, white. No red (the emergency's). The order never changes |
| Key 0x8038 | 4 bytes per colored contact: its ID (u24, little endian), then bit 7 set for a talkgroup (group or all call), bits 0-3 the color. At most 32; the editor writes the first 32 colored contacts (one entry per ID and kind) and greys out the select past that |
| Radio | `ui_svc_w2_color`: the table is read into RAM when a codeplug lands (129 bytes), looked up per frame without touching flash |
| Editor | Talkgroups and Contacts tabs: a single entry's **Color**, with a swatch |

Tests: `uiFlowTest.c` (Tactical's clock and SQ, Zulu on both styles, the band amber, the caller's and the talkgroup's
color, the emergency's red: the simulator's `w2color:` token and `paper=` check), `radioCoreTest.c` `test_w2_style_keys`
(the Zulu bit, the table, a radio and a talkgroup of one ID kept apart, past 32), `desktop/test/w2wfp.test.mjs` (the key's
round trip, at most 32, the Zulu bit).

## 39. Auto timeslot

A DMR channel's timeslot can be **Auto**: the radio finds the slot its talkgroups are on, and keeps it. For a channel
whose slot isn't known, such as one imported from a list without a timeslot.

| | As programmed (TS1, TS2) | Auto |
|---|---|---|
| Plays | its talkgroups on its slot | its talkgroups on either slot |
| PTT talks on | its slot | the slot of the last call that played, else the programmed one |
| Kept | in the channel record | the slot learned, in key 0x8039 |

### 39.1 Learning

When a call that played on an Auto channel ends, the radio core takes the call's slot (`radio_dmr_view_t.rx_ts`). A
call that digital monitor played teaches nothing: it may not be one of the channel's. Learning only needs the slot to be
known, so it takes a repeater's bursts (direct mode bursts carry no slot). The new slot is in force at once: PTT talks
there, and the reply window stays (the stack hears both slots before and after, so the change is only the slot we
transmit on, `dmr_call_configure`).

The radio task doesn't write flash. The view carries the slot learned (`ts_learn_seq`, `ts_learn_ch`, `ts_learn_ts`);
the UI writes it into 0x8039 as a storage job (`ui_svc_w2_ts_learned`). Until then, and on a codeplug that isn't ours
(never written), the radio core holds it itself for one channel until power off. A key written by the editor (Auto
off, or another slot) takes over from what the radio holds.

### 39.2 Stored

Key 0x8039, two bits a channel (channel n at bits 2(n-1), four channels a byte, low bits first): 0 as programmed, 1
Auto with no slot learned, 2 Auto on TS1, 3 Auto on TS2. Cut after the last byte that isn't 0, absent when no channel
is Auto. The radio changes 1, 2 or 3 to 2 or 3; never 0 (a channel stays as programmed unless the editor sets it).

### 39.3 Editor

The Timeslot picker (Channels grid and form) offers 1, 2 and Auto; Auto shows the slot learned, "Auto (TS2)". Reading
the radio back shows every slot it learned. Picking 1 or 2 ends Auto. The channels CSV has a **Timeslot Auto** column:
No, Auto, Auto TS1, Auto TS2. The EZ Importer (17.2) sets Auto on every DMR repeater channel of a sheet that has
no timeslot column (note `ts_auto`); simplex DMR channels keep their slot, as direct mode bursts don't carry one.
Confirmed on a DM-32UV through a repeater (2026-12-01).

### 39.4 Debug link

`dmr.ts_auto` (the channel's state), `dmr.ts_learn_ch` and `dmr.ts_learn_ts` (the last slot learned),
[debuglink.md](debuglink.md) section `dmr`. `tools/scan_watch.py` logs them.

### 39.5 Limits

- One slot per channel: two talkgroups of one channel on different slots make it follow the last call heard.
- Both slots heard means a call on the other slot for the channel's talkgroups plays even while the radio would have
  talked on this one; a reply goes to the slot it came on.
- The radio core holds one unwritten slot at a time: a second learned before the first is written replaces it in RAM.

## 40. PTT tone A and B

The Radio tab's **PTT press** tone offers, besides On and Off, **PTT tone A** and **PTT tone B**: the talk permit
sounds of two other makes of radio, as the start signaling tone (key 0x0007, codeplug-settings.md 3.3) on the speaker
in every mode, a chain of steps played as the radio is keyed (2: the radio keys when the tone is over). No firmware
change: the radio plays the chain as it plays any custom start tone.

| Style | Steps (Hz, ms) | Measured from |
|---|---|---|
| PTT tone A | 1570 40, 1050 40, 1570 40, 1310 50 | a recording of a portable's talk permit (2026-12-01), four presses alike |
| PTT tone B | 1000 120 | another portable's, three presses alike |

The editor reads a start tone back as A or B when its steps are those exactly, else as Custom.

## 42. Local time

The clock (Modern, Tactical) shows local time: GPS UTC plus the hours from UTC (key 0x802B, standard time) plus one
hour while daylight saving is in effect. Zulu (bit 3, 38) still shows UTC.

| Home extras (0x802C) | Rule | Daylight saving |
|---|---|---|
| neither bit 4 nor 5 | none | never (Arizona, Hawaii, most of the world) |
| bit 4 | US and Canada | 2nd Sunday of March 02:00 standard time to 1st Sunday of November 02:00 daylight time |
| bit 5 | Europe | last Sunday of March to last Sunday of October, 01:00 UTC both |

The rule needs the GPS date: with no date yet the clock shows standard time. `core/ui/clock_local.c`
(`clock_local_minutes`), host test `clockLocalTest`.

The editor's Radio tab: **Daylight saving** (Off, US / Canada, Europe) next to the hours from UTC, and **Use this
computer's time zone**, which sets both from the computer's (New York: UTC-5, US / Canada). An older codeplug or one
with no rule shows standard time, as before.

## 43. Paging: two-tone and QCII

A channel can carry a pager: a two-tone pair, or a QCII cap code, in the CPS. When the radio hears that pair on
that channel it plays the beep alert and flashes the screen red and white for two minutes, or until OKAY (the
home/clear key does it too). Off by default; nothing pages until a channel is programmed.

A page may be three or four tones as well as two, as a Kenwood's **Decode(2-tone 3)** and **Decode(2-tone 4)** pages
are, and the **Paging** tab is laid out as that radio's 2-tone page is: the pages (No., single tone, name, the tones),
an **Encode** section with the two tone durations, the gap between the tones, the silence before the first and the
page's sidetone, and a **Decode** section with the tones A to D the radio listens for. The gap, the lead-in and the
sidetone are the radio's (keys 0x8048, 0x8049 and 0x804A), and a page sends its first two tones, as the encode section
of that page has.

The design, the record the CPS writes (settings-area key 0x0B00 + channel - 1), the QCII plan and what is built of
it: [paging.md](paging.md). The decoder's host test is `tests/host/pagerTest.c`, and the tones a page is sent with
are the beep engine's steps, as the PTT tones are (40).

## 44. MDC-1200

MDC-1200 is the data burst that tells a Motorola console which radio is talking on an FM channel. It is set in the
CPS: the radio's own unit ID under **MDC ID** on the Radio tab, and each **FM** channel's own **MDC 1200** setting
(off, on PTT press, on release, both) with an optional ID of its own. A contact's mode offers **MDC 1200** too, so a
contact can name a unit.

The keys (0x803C the radio's ID, 0x803D and 0x803E per channel), the frame and the burst's encoder
(`core/mdc/mdc1200.c`, checked against an independent implementation of the same frame) are in
[mdc1200.md](mdc1200.md). What is still to come is the wiring that keys the burst at PTT press and release.

## 45. Removing truly duplicate channels

A codeplug built by hand, or by several imports, collects copies of the same channel. Each copy carries the same
warnings as the original, so the Problems tab fills with lines about channels that are one channel, and the real
problems are harder to find.

The Problems tab's **Remove N duplicate channels** button removes them in one press, after a confirmation. What counts
as a duplicate is strict: every stored field but the channel's number has to match — frequency (RX and TX), mode, both
tones, contact, RX group list, colour code, timeslot, bandwidth, power, every flag, and the name. Two channels on the
same frequency that differ in anything at all — a different name, a tone, a mode — are two channels, and both stay:
the tool hunts only channel information that is the same twice.

A zone or a scan list that held both keeps the copy that stays (its entry for the removed one is dropped, and a scan
list's priority channel pointing at it is cleared), the channels are renumbered from 1 over the gaps, and the whole
thing is one undo step. `model.js`'s `duplicateChannels(m)` is the test: it lists the copies to drop, and
`tests/w2wfp.test.mjs` covers identical copies, three copies of one channel, and the near-misses that must survive.

## 46. 1.9.10: a radio that crashed on an FM broadcast station starts again

1.9.7 radios tuned into an 88-108 MHz station locked up and restarted into it, forever. 1.9.8 and 1.9.9 did not get
them out (hardware-dm32.md 8.7 has why the second receiver is not proven to be the cause).

| Part | What it does |
|---|---|
| The band | 65-108 MHz stays, on the channel receiver. In 1.9.10-1.9.11, after a crash with no clean run, a saved channel or VFO in it was passed over for the VFO; since 1.9.12 no channel or VFO tunes the band (47) |
| The start | a saved VFO outside the bands is dropped (as before), and a saved **channel** outside them now starts the VFO instead, saved at once (`radio_sm_init`) |
| Safe start key | the board's last side key (SK2 on the DM-32) held at power-on, PTT not held: a safe start whatever the crash record says (crash-log.md 3.1) |
| Safe start | saves its VFO at once; on a build with no VFO it tunes the first channel |
| Crash count | crashes stay in a row until a start runs 2 minutes; opening the Crash log no longer restarts the count. 2 in a row make a safe start |
| `bcast_power` | returns with no broadcast receiver, whatever the flags say |

Tests: `radioCoreTest` test_boot_guard, `crashTest`.

Two-tone paging in the same update (paging.md 7): each tone measured over 40 of its cycles in three bins, so a page up
to 2 % off frequency is heard (it had to be within about 0.2 %); and a channel with no entry in the pager map pages
nobody, where it used to keep the last channel's decoders listening (the wrong-channel alerts in scan). The EZ
Importer lists a system page's categories to pick (17.4); the Mac CPS is ad-hoc signed so it opens (guide 1).

## 47. FM radio (1.9.12)

From Will (2026-12-06): broadcast stations are a radio function reached from the menu, as on the radio's own firmware,
not codeplug channels. Built with `CONFIG_BCAST_FM` on a board with `CAP_BCAST_FM`.

### 47.1 The radio core

| Item | Behavior |
|---|---|
| Requests | `RREQ_FMR` (arg: the station's Hz, 0 = end), `RREQ_FMR_STEP` (arg: +1 / -1). `radio_req_fmr`, `radio_req_fmr_step` |
| The station | `view.fmr`; view.ch is an FM, 25 kHz, receive only channel "FM radio" at the station. The channel or VFO before it (`fmr_ch`, `fmr_vfo`, `fmr_base_mode`) comes back when it ends |
| Where it plays | the broadcast receiver if the board has one (`board.bcast`), else the channel receiver at its widest filter (airband-and-broadcast.md 4.3). Listened to whatever the squelch (`bcast_listening`), LED off |
| Starting | refused out of the band, while transmitting or in hotspot mode. A scan or dual watch ends where it started (FM only: the channel isn't watched) |
| Ending | `RREQ_FMR` 0; PTT (it talks on the channel, `ptt_down`); any request that retunes (channel, zone, VFO, scan, dual watch, hotspot); a codeplug reload |
| Steps | the broadcast step setting (airband-and-broadcast.md 4.4), wrapping in 87.5-108 MHz. A typed 65-87.5 MHz still plays |
| Saving | never: `persist()` returns while `view.fmr`, so a start is never on a station |
| Channels and the VFO | `ch_band_ok`: the band is no channel's or VFO's. The VFO refuses it (typed, copied) and steps past it (`band_wrap`); a saved one starts elsewhere (`boot_skips`); a channel there (an older codeplug's) is silent (`bcast_shut`) and refuses TX |

### 47.2 The screens

| Screen | Keys |
|---|---|
| `fmradio` (Menu, the last entry, `UI_FEAT_BCAST`) | Up / Down, the knob: a step. Digits then OK: a station (whole MHz up to three digits, else tenths: 98 = 98.0, 981 = 98.1, 1015 = 101.5). OK: the presets. Long OK: save the station. Back: digits cleared, else the end (`leave`). After PTT the station comes back |
| `fmpresets` | Save this station, then the presets (up to 20). OK plays one; long OK removes it |

The presets and the last station are on the radio, in the settings area: key 0x804C (u16 LE each, 10 kHz units) and
0x804D (the last station, the same units), written by the radio (`ui_svc_fmradio.c`). The CPS never writes them; a
write keeps them (kv.js `areaForWrite`).

### 47.3 The CPS

No broadcast channels. `RADIO_BANDS_HZ` leaves out 65-108 MHz, so the importers skip it; an RX frequency typed there is
refused (`editor.err.bcast`); a codeplug decoded with channels there has them removed (`decode`, `bcastRemoved`) and the
editor says so (`editor.bcast_removed`) and marks the codeplug changed, so the next write removes them from the radio.
An import's go the same way (`change`).

Tests: `radioListenBandsTest` (test_bcast_channel, test_bcast_dead, test_bcast_vfo), `aprsRadioTest`
test_bcast_channel, `uiFlowTest` (W FM radio flows), `desktop/test/w2wfp.test.mjs` and `editor.test.mjs`.

The same update: the page's sidetone plays once the carrier is down (paging.md 6), and the settings area's continuation
holds about 500 trunked talkgroups (codeplug-settings.md 2.4; 1.9.11).

## 48. P2.1: the master channel list, experimental 700/800 MHz receive

- **All channels** (CPS, `editor/app.js`, `views.js`): the channels table, back as the first of the advanced tabs
  (`ADVANCED_TABS`). Every channel, whatever its mode, kind, system or zone; filter, sort, edit in place and bulk edit
  as in any table. A read-only **Zones** column (`inZones`) names the zones that hold the channel, or "(no zone)".
  **Add to zone** puts the checked channels (or the focused one) at the end of a zone, each once, refused whole when
  the zone would pass `LIMITS.zoneChannels`; one undo step. Tests: `desktop/test/w2wfp.test.mjs`.
- **Experimental receive** ([radio-features.md](radio-features.md) 6.2, the radio's hardware page): the board's
  receive-only ranges reach 700/800 MHz public safety, the US cellular bands left out. Every receive mode works there;
  the setting is turned on past a disclaimer screen (`rxext`). The CPS warns on such a channel (`ext_rx`) and imports
  rows there receive only (`EXT_RX_HZ` in `codeplug/model.js`). Tests: `radioCoreTestP25` (`test_rx_ext_digital`),
  `uiFlowTest` (the disclaimer flows), `desktop/test/w2wfp.test.mjs`.

## 49. P2.1: Modern's menu as a grid of tiles

The menu (screen `hub`) carries `SF_GRID`: in the Modern style, on a color display at least `UI_TALL_PX` high, the list
draws as tiles (`ui_draw_grid`, ui_screens.c) and stays a list otherwise, or where a tile would be under 24 px.

| Item | Rule |
|---|---|
| Layout | 3 columns by 3 rows, nine to a page; the page is the focus's; dots under the grid when there is more than one page |
| Tile | a rounded square in the entry's color, its picture in white (`UI_ICON_*`, drawn from shapes, no bitmaps), the name under it in the small font, or the tiny one where "Contacts" won't fit a third of the screen |
| Focus | a ring in the theme's focus color, the name in the full text color (the others dimmed) |
| Marks | a dimmed entry's tile is gray; a warning (unread messages) puts a dot on the tile's corner |
| Keys | as the list: Up and Down step the focus, OK opens, the digits open by number |

A list screen opts in with `SF_GRID` and sets each row's `icon` (`ui_item_t`). Tests: `uiFlowTest` (the grid's flows:
it draws, Down and OK, a number).

## 50. E2.2: identity per mode, global or per zone

Each mode's own ID, and the DMR and NXDN talk alias, is global or set per zone (Will, 2026-12-14). The Codeplug Editor's
Radio tab has an Identity section with a sub-tab per mode (DMR, NXDN, P25, MDC-1200). Keys 0x8050-0x8057
([codeplug-settings.md](codeplug-settings.md) 3); code `core/codeplug/codeplug_ident.c`, `desktop/cps/static/js/codeplug/ident.js`.

| Value | Global (as before) | Per zone |
|---|---|---|
| DMR ID | the codeplug's DMR ID | 0x8052, u32 a zone |
| NXDN unit ID | the NXDN radio-wide record | 0x8053, u16 |
| P25 unit ID | the P25 radio-wide record | 0x8054, u32 |
| MDC ID | 0x803C | 0x8055, u16 |
| DMR talk alias | 0x8051 (none when absent; never the radio name) | 0x8056, 16 bytes |
| NXDN talk alias | 0x8026 | 0x8057, 14 bytes |

- **Order.** A channel's own ID first (the record's ID field, or a trunked system's), then the zone's, then the global
  one. A zone with 0 or an empty alias uses the global one. The VFO always uses the global ones.
- **When.** The radio core sets the zone (`codeplug_ident_zone`) when it selects a channel or the VFO (`ident_apply`,
  radio_sm.c), before the channel takes its IDs; the DMR ID in use (`codeplug_own_dmr_id`) and the MDC ID follow.
- **Layout.** The per-zone values are in zone order, a fixed width each, cut after the last zone with one, so a
  codeplug that uses none of them has none of the keys. The editor keeps a zone's values whether or not its scope is
  per zone, so switching the scope back loses nothing.
- **Limit.** Adding or deleting a zone on the radio (zone editing, zone sharing) doesn't shift the arrays: the values
  stay with the zone numbers until the next write from the editor.
- **No alias for P25 or MDC.** MDC-1200 carries only the unit ID. P25 radios' talker alias uses a manufacturer format
  that isn't published.
- **Entry.** P25 and MDC IDs are typed in decimal or hexadecimal (a choice per mode; 0x or a trailing h is hexadecimal
  either way), and the other form shows beside each.
- **Callsign.** 0x8058, at the top of Identity (Will, 2026-12-15): letters, digits and /, at most 10, stored upper
  case. The SFR CW ID and APRS send it (`codeplug_callsign`). None set: no CW ID (counted as cut) and APRS has no
  callsign.
- **Radio name.** A label for the codeplug, to tell files apart. It is never transmitted: not the CW ID, not APRS,
  not a talk alias. The network host name and SNMP still show it, on the wire to a computer only.

Tests: `identTest` (the zone's values, the fallbacks, the VFO), site `ident.test.mjs` (round trip, keys cut, values
follow a moved zone, the Problems checks, the decimal and hexadecimal entry), `identitypart.test.mjs` (the form's
fields change the model, global and per zone; w2wfp.md 62).

## 51. E2.2: voice prompts

Spoken channel, zone and mode, for a radio used by ear (an accessibility request, 2026-12-15). Settings > Sound >
Voice prompts (off by default, `rs_flags` bit 0x80). Code `core/radio/voice_prompt.c`; build switch
`CONFIG_VOICE_PROMPTS` (on for the DM-32, off on a board without a PCM speaker path).

| When | Said |
|---|---|
| A channel step (knob, arrows) or a channel picked by number | "channel 5 D M R": its place in the zone, 1 first, then the mode |
| A zone change | "zone 2 channel 1 F M" |
| The VFO on or off | "V F O F M", or the channel as above |
| Speak status (a caller's actions), or the third programmable key held on a radio that has one | the zone, channel and mode, whether Voice prompts is on or not |

- **Sound.** The phrase plays through the beep path as the pattern `BEEP_VOICE`, at the tone volume, mixed into
  received audio as a beep is. A new phrase replaces one still playing, so a fast turn of the knob says only where it
  stops. When a phrase is said, the zone start tone isn't played: one sound plays at a time.
- **Words.** 17 clips (`VP_*` in `voice_prompt.h`): the digits, zone, channel, VFO, FM, DMR, NXDN, P25. Each is 8 kHz
  4-bit IMA ADPCM, 60 ms apart in a phrase.
- **The pack.** Synthesized speech, never committed (AGENTS.md rule 2). `tools/voice/make_prompts.py` speaks each
  word with espeak-ng, trims it, codes it and writes `voice/prompts.c` (ignored); the build links it when it is there.
  Without it the pack is an empty stand-in: the row is dimmed ("Voice prompts: not in this build") and `BEEP_VOICE`
  is a short tick. Release builds are made with the pack; about 40 KB of flash.
- **Flash.** The DM-32's image with the pack is 886,488 bytes of the 901,120 below the codec slot (0x0300C000 to
  0x030E8000): about 14 KB left.
- **Later.** A better voice (Piper) when its files can be fetched; channel and zone names spoken (the CPS would make
  those clips); the pack in the external flash instead of the image.

Tests: `voicePromptTest` (the digits, the phrase, the gap, a word the pack lacks, the decoder against the coder of
`make_prompts.py`), radioCoreTest (the setting stored and applied).


## 52. 2.3.0: no dual watch

Dual watch is out of RadioWorks, P and E (Will, 2026-12-17). The DM-32's build sets `CONFIG_DUAL_WATCH ?= n`
(`boards/dm32/config.mk`); the upstream code stays and still builds with the switch on.

| Where | Without dual watch |
|---|---|
| Radio | No dual watch screens, menu rows or key functions. SK2 starts and stops a scan on a press, as on its long press (`board_keys.h`) |
| A codeplug from an older build | An A/B or Dual watch key reads as Default (`keyassign_allowed`), so the key does what the board gives it |
| Settings from an older build | A dual watch that was running at power off doesn't come back |
| CPS | A/B and Dual watch aren't offered on the Buttons page; a codeplug that has one shows Default (`KEY_FN_RETIRED`, `records.js`). The radio ignores the value either way |

Tests: `keyassignTestNoDual` (a stored A/B or Dual watch key reads as Default), the app's keys tests (the two
functions retired).

## 53. P2.3.0: FRS/GMRS in FM only

RadioWorks' public P line transmits in FM only on the FRS/GMRS frequencies of 47 CFR Part 95 (Will, 2026-12-17). The
private E line keeps digital there. Build switch `CONFIG_PART95_FM_ONLY`, on in the P line's `boards/dm32/config.mk`.

| | |
|---|---|
| Frequencies | 462.550-462.725 MHz (FRS/GMRS 1-7, 15-22, GMRS repeater outputs) and 467.550-467.725 MHz (FRS 8-14, GMRS repeater inputs), ends included (`radio_part95.h`) |
| Radio | PTT on a DMR, P25 or NXDN channel or VFO whose TX frequency is there is refused: `tx_deny=part95`, "FRS/GMRS: FM only", then "Pick an FM channel" or, in the VFO, "Switch the VFO to FM". DMR text and positions there are refused the same way. Receive is unchanged. A trunked channel's frequencies are the system's and aren't checked |
| CPS | A channel with TX there, a mode other than FM and RX only off is an error (`part95_fm_only`): the codeplug isn't written until it is FM or RX only. Imported channels are checked the same way |
| Probe | `PART95_FM_ONLY` in the build's features |

Open: whether a receive-only digital channel there stays allowed (it is now).

Tests: radioListenBandsTest (`test_part95`: the band's ends, DMR refused, FM keys, a TX frequency just outside keys),
the app's w2wfp tests (the editor's check).

## 54. 2.3.0: no satellite passes

Satellite passes are out of RadioWorks, P and E (Will, 2026-12-17). The DM-32's build sets
`CONFIG_SATELLITE_TLE ?= n` (`boards/dm32/config.mk`); the upstream code ([satellite.md](satellite.md)) stays and still
builds with the switch on.

| Where | Without satellite passes |
|---|---|
| Radio | No TLE storage, pass prediction or tracking. Tools has no Satellite row, so no pass list, satellite detail or TLE editor. The 12 KB of update staging the feature kept is free |
| Debug link | The satellite command (0x26) answers as for any build without the feature |
| CPS | No Satellite TLE Update page and no card for it on the Tools page (the app builds them only when a radio it lists has the feature). After a firmware update the CPS doesn't offer to load TLEs, since the radio doesn't report the feature |
| TLEs from an older build | Unused: the radio no longer reads them |

Tests: `uiFlowTest` (Tools has no Satellite row), the app's `i18n_test` (no TLE page or card).

## 55. 2.3.0: Modern in Bright mode is the standard display

A new RadioWorks radio shows Home in the Modern style, Bright mode (Will, 2026-12-17), P and E. Two build values,
set in `boards/dm32/config.mk` ([build-config.md](../build-config.md)):

| Value | DM-32 | What it does |
|---|---|---|
| `CONFIG_W2_STYLE_DEFAULT` | 2 (Modern) | in a build without Standard (section 30), the style shown for Standard and for a codeplug with no Display style. Upstream's default, 1, keeps Tactical. The radio writes the style back to the codeplug's key, so the CPS then reads Modern |
| `CONFIG_THEME_DEFAULT` | 1 (Light) | the theme of new or reset settings: Bright mode. Upstream's default, 0, keeps Dark |

| Radio | Display |
|---|---|
| New, or settings reset | Modern, Bright mode |
| Updated from an older build, codeplug with no Display style | Modern, in the mode it had. A codeplug written with Mode set to Bright mode changes it |
| Codeplug with Tactical or Modern set | That style, as before |
| Bright / Dark mode chosen on the radio | Kept, as before (section 30) |

The CPS's Display style and Mode lists say what Not set gives: Modern, and the radio's own mode (Bright mode on a new
radio).

Tests: `uiFlowTestModern` (no style or Standard gives Modern, Tactical still chosen), `settingsTestBright` and
`settingsTest` (new settings take the build's theme).

## 56. DMR Tier I (direct) and Tier II (repeater) conventional

DMR conventional stays on the existing conventional DMR engine: a plain channel (kind 0, mode `dmr`), with no new codeplug
kind, system type, protocol index or firmware field. The CPS names the two ways that engine runs from the same rule the
firmware uses, and the EZ Importer accepts RadioReference conventional tables that name DMR or its Tier I/II forms.

### 56.1 Names in the CPS

A conventional DMR channel is **DMR Tier I (direct)** when `txHz` is absent or equals `rxHz`, or when Force Direct Mode
(`dmo`) is on. It is **DMR Tier II (repeater)** when `txHz` is a separate frequency and Force Direct Mode is off. The
rule is `dmrDirect(c) = !(c.txHz && c.rxHz !== c.txHz && !c.dmo)` in `desktop/cps/static/js/codeplug/kpg.js`; it is the
firmware's `cfg.rmo = ch->tx_hz != 0 && ch->rx_hz != ch->tx_hz && !ch->dmo` in `core/radio/radio_sm.c` (`dmr_configure`).

| Place in the CPS | What it shows |
|---|---|
| System/Personality protocol list (`editor.w2k.proto_dmr`) | **DMR Tier I (direct) / Tier II (repeater)**; the General box explains the rule (`editor.w2k.dmr_tier_help`) |
| Channel dialog (DMR group) | The channel's tier as a note, as the frequencies and Force Direct Mode change (`editor.dmr.tier1`, `editor.dmr.tier2`), with one line of help (`editor.dmr.tier1_help`, `editor.dmr.tier2_help`); Force Direct Mode has its own help (`editor.dmr.dmo_help`) |
| Channel table Mode column | The channel's tier instead of a bare "DMR" |
| System/Personality list Type column and Zone/Channel Personality Information Protocol row | The channel's tier |

`dmrTierKey(c)` is the one function behind all four places, so the text the user reads always agrees with the engine. The
strings live in `desktop/cps/i18n/en.json`.

### 56.2 RadioReference conventional and Tier I/II tables

`rrMode()` in `desktop/cps/static/js/codeplug/rr.js` accepts, besides `FM`/`FMN`/`P25`/`NXDN`:

| Mode text (case, spaces, `_`, `-` and parentheses ignored) | Result |
|---|---|
| `DMR`, `MOTOTRBO`, `DMR Conventional`, `DMR Conv` | `{mode: "dmr", kind: 0}`, no fixed tier: the Input column decides (present: repeater; absent: simplex direct) |
| `DMR Tier I`, `DMR Tier 1`, `Tier I`, `Tier 1`, optionally with `(direct)` or `Direct`, and `DMR Conventional Tier I` | `{mode: "dmr", kind: 0, tier: 1}`: direct mode, TX forced to RX, `dmo = true` |
| `DMR Tier II`, `DMR Tier 2`, `Tier II`, `Tier 2`, optionally with `(repeater)` or `Repeater`, and `DMR Conventional Tier II` | `{mode: "dmr", kind: 0, tier: 2}`: Input is the repeater's TX frequency |
| `DMR Tier III`, `DMR Tier 3`, or a conflicting label such as `DMR Tier I repeater` / `DMR Tier II direct` | `null`: not a conventional DMR row (Tier III stays with the trunked system reader) |

For each imported DMR conventional channel, `importRr()` sets the colour code from the Tone columns as before. A table
has no timeslot column, so a channel that runs through a repeater (`!dmrDirect(c)`) gets `tsAuto = 1` and adds the
`ts_auto` note; a direct Tier I or simplex channel keeps `tsAuto = 0` and its fixed timeslot. One tier does not change
how the firmware runs the channel: `dmo = true` makes the radio use RX for TX, and a split frequency without `dmo` makes it
a repeater channel. Talkgroup tables, contacts, RX group lists, scan add/skip and the 64 talk group / 100 channel zone
limits are unchanged.

### 56.3 Invariants, bounds and proofs

1. **One engine, no new stored fields.** Invariant: a DMR conventional channel remains kind 0, mode `dmr`, and the
   protocol index stays `PROTOS[1] = "dmr"`. Proof: `dmrTierKey` and `dmrDirect` read only `rxHz`, `txHz` and `dmo`;
   no codeplug record, key or constant is added, and `channelmodes.js` never creates a kind for DMR conventional. The
   existing `dmo` bit, frequencies and record fields keep their ranges: TX/RX are 32-bit Hz checked by the existing band
   rules; `dmo` is one bit; names stay within 16 characters. Thus an existing DMR channel reads back with the same bytes
   and gets the matching name without migration.
2. **Name agrees with the engine.** Invariant: for every conventional DMR channel `c`, the CPS displays
   `DMR Tier I (direct)` iff the firmware will run it in direct mode, else `DMR Tier II (repeater)`. Proof:
   `dmrDirect(c) = !(c.txHz && c.rxHz !== c.txHz && !c.dmo)` is the negation of `radio_sm.c`'s
   `rmo = tx_hz != 0 && rx_hz != tx_hz && !dmo`; `views.js` uses `dmrTierKey` in `modeText` and in the DMR note (reading
   the current form frequency values and `work.dmo`), and `editor/kpg.js` uses it in `typeText` and the Personality
   Information Protocol row. The note follows the Force Direct Mode row in form order, so `sync()` has already written
   the box's new `dmo` into `work` when it formats the note. No other display path formats a bare DMR mode.
3. **RadioReference rows are classified within fixed bounds.** Invariant: `rrMode` returns a conventional DMR result
   only for the finite mode spellings in 56.2, and `null` for Tier III and conflicting labels. Proof: the normalizer
   upper-cases and collapses spaces, `_`, `-` and parentheses; the anchored regular expression accepts only
   `DMR`/`MOTOTRBO`, `DMR Conventional`/`Conv` with optional `Tier` 1/2, or `Tier` 1/2 with optional `direct`/`repeater`,
   and rejects a direct/repeater word that disagrees with the tier. `DMR Tier III` leaves an extra `I` and so matches no
   branch. In `importRr`, Tier I sets `tx = rx` before the band check and `dmo = true`; every other DMR row uses
   `mhz(Input) || rx`. The existing `m.channels.length + made.length >= LIMITS.channels` check bounds additions at 1024
   channels; `makeZones`/`zoneRoomTake` still split zones at 100 channels and 64 talk group channels, and conventional DMR
   channels are not talk group channels (`isTalkGroupChannel` is false for kind 0). `tsAuto` is only a value 0-3 in the
   existing Auto timeslot key (0x8039); direct rows keep 0, repeater rows get 1.
4. **Contacts, group lists and scan settings stay intact.** Invariant: importing DMR tables never edits existing
   contacts, RX group lists, zones' scan membership or channel scan flags, and a channel's own contact/RX group list
   round-trips. Proof: `importRr` only appends channels and `placeSystems` appends/finds the DMR system; it never calls
   `remove` on contacts or lists. New channels use `newChannel` defaults (`zoneSkip=false`, `allSkip=false`,
   `groupScan=false`, `rxList=null`, `contact=null`), and the test assigns a contact and RX group list after import;
   `encode`/`decode` store the channel's contact and list by number and `syncKpg` leaves a channel's own list alone
   (w2wfp.md 9). A learned `tsAuto = 3` (Auto TS2) and a fixed slot 2 survive the round trip, and Scan Add off
   (`zoneSkip = true`) survives. No encryption path is involved: DMR privacy/AES stays off and no key is added.

Tests: `desktop/test/w2wfp.test.mjs` ("DMR conventional: Tier I (direct) and Tier II (repeater) names, RR Tier I/II table
import, Auto timeslot, contacts and group lists") and `desktop/test/editor.test.mjs` ("DMR conventional channels show their
tier..."), with the existing mode, editor, i18n and w2wfp tests. Bounds checked there: 64 talk groups and 100 channels
per zone (`LIMITS`), 16-character names, radio band filtering, 1024-channel cap and the existing key map.

## 57. P2.5.0: Capacity Plus repeater import and system Save (issue #37)

### 57.1 One repeater per carrier on a Capacity Plus page

**Statement with bounds.** For every Capacity Plus or Linked Capacity Plus page `sp`, `cpRepeaters(sp)` returns one
entry per distinct carrier (`rxHz = hz`, `txHz = 0`, `cc = sp.colorCode ?? null`), in site and page order, with no
carrier paired with another as its transmit frequency. The count is bounded by `0 <= |repeaters| <= |unique carriers
across all sites|`, and `cpSitePlan(sp).reps` has at most `CP_REPS = 8` entries. Every entry satisfies `rxHz > 0`,
`txHz = 0`, `cc` in `null` or `0..15`.

**Precondition.** `sp.sites` is an array of parsed sites, each `s.freqs` an array of `{hz, ...}` with valid positive
Hz values; `sp.colorCode` is `null` or `0..15`.

**Effect.** Importing a page with `n` distinct carriers on one site writes `n` repeaters (up to 8), each with its
carrier as the receive frequency and an unknown transmit frequency. A four-LCN single site such as Desert Sands
Unified School District (LCNs 01-04: 451.100, 451.850, 451.950, 452.125) imports four repeaters, not two RX/TX pairs.
A multi-site page writes one explicit `{site, first, nrep}` row per site whose repeaters form one contiguous slice of
the capped pool, numbered with the page's site number (1..15).

**Proof.** `cpRepeaters` iterates each site's `s.freqs`, skips an Hz already in `seen`, and pushes exactly one
`{rxHz, txHz: 0, cc}` per new Hz; each push adds one element, so the result has at most one entry per distinct Hz
across all sites and the loop terminates after `sum_s |s.freqs|` steps. `cpSitePlan` deduplicates Hz per site, maps a
new Hz to the next slot only while `all.length < CP_REPS` (otherwise to 0, not pushed), and records `idxs` for the
site's carriers; a site is kept only when its indices are contiguous, unclaimed, in `1..15`, unique and fewer than
`CP_SITES = 8`, so every kept site is a disjoint slice of the `<= 8`-entry pool and every slice index is in range.
No pair is ever formed, so `txHz` is always 0, which `mode_cp.js` accepts and `cp_plug_parse` accepts.

**What it does not touch.** Capacity Plus talkgroup import, the `maxId = 255` 8-bit address rule, zone splitting at
64 talk groups / 100 channels, the record encoding/decoding in `mode_cp.js`, and the firmware follower are unchanged.
Tier III, P25 and Connect Plus site parsing and import are untouched.

**Interaction.** `cpRepeaters` and `cpSitePlan` use the same carrier order, so a multi-site page's site slices remain
contiguous in the capped pool and the record's version 2 site list keeps the same `{site, first, nrep}` meaning.
The repeater table in the system form still edits each repeater's RX, TX and colour code; a user can fill TX later.
Tests: `desktop/test/w2wfp.test.mjs` (Erie County page, sid 7720 multi-site page, DSUSD four-LCN page, multi-site
site list) and `desktop/test/editor-form.test.mjs` (Capacity Plus system Save).

### 57.2 A read-only table does not block or crash Save

**Statement with bounds.** A `custom` field in a form whose render-only part omits `parse` contributes zero errors on
Save. `formDialog`'s Save collects `f.parse?.(work) ?? []` for every visible custom field, so the error list length is
above 0 only for fields whose `parse` returns errors. Capacity Plus's talkgroup table (`sys.cp_tgs_table`) and Connect
Plus's (`sys.cn_tgs_table`) declare `parse: () => []` and read no inputs.

**Precondition.** The system form is opened for a Capacity Plus or Connect Plus system; the working copy satisfies
`form.fields` with a repeater pool / site table and `form.entries` as stored; the talkgroup table is read-only.

**Effect.** On Save, the parser for the repeater pool, site list and site/LCN tables runs as before; the talkgroup
table returns no errors; the dialog's `onSave` runs `api.change` and applies the edited fields, and the dialog closes.
A validation rule that blocks a single-site Capacity Plus system with no dedicated control channel and a
hunt/repeater pool is not present: `mode_cp.js` `classes` is empty (no `mode_no_control` warning), `validate` reports
`cp_no_repeaters` only for an empty pool, and `validateModes` accepts a type 5 record with `entries = []`.

**Proof.** Before the fix, `formDialog` called `f.parse(work)` unconditionally and `sys.cp_tgs_table` had no `parse`,
throwing `TypeError: f.parse is not a function` before `onSave`; the Save button appeared dead or the dialog stayed
open. The guard makes the call safe for any render-only custom field and the explicit `parse: () => []` keeps the
contract uniform. `repeaterTable` and `siteTable` still validate each typed RX/TX/site cell and only write
`form.fields` when `bad.length === 0`; `syncFields` still writes the talkgroup list from the channels before encode.
The bounds of the saved fields are unchanged: repeaters `0..CP_REPS`, site slices inside the pool and disjoint,
talkgroup addresses `1..255`, and the form's `onSave` copies the working fields onto the stored system.

**What it does not touch.** Other system types' tables; channel/talkgroup editing; radio firmware; codeplug record
format; i18n strings. A Connect Plus system gets the same safe Save path without changing its beta receive-only
behavior.

Tests: `desktop/test/editor-form.test.mjs` (Capacity Plus system form Save after editing a repeater RX frequency, and
a custom render-only field not blocking Save) and `desktop/test/w2wfp.test.mjs` (Connect Plus talkgroup table parse).

## 58. P2.5.0: DM-36 support, P25 LSM receive, paging fallback and CPS Transfer

The DM-36/CPS work from `w2wfp/w2wfplab` branch `dm36-cps-2.5.0` at commit
`c318206491b423b1261d79b8480c051833febaba` (based on P2.4.1 `c75b95f`) is brought in as the 38 changed files of that
branch. It adds no codeplug files, no encryption, no Lab2.0 content and no transmit registration or affiliation rule:
P25/NXDN stay receive-only (NAS) by default and DMR/MotoTRBO roaming and control-channel reading stay receive-only.
The silo branch added no formal proof blocks of its own; every silo section is checked here in the proof form.

### 58.1 P25 LSM/CQPSK receive and the DM-36 receive copy

**Statement with bounds.** `CONFIG_P25_LSM_AUTO` is 0 on the DM-32UV and 1 on the DM-36 (`boards/dm36/board.mk`
`-DCONFIG_P25_LSM_AUTO=1`; default in `core/config.h`). In `air_softmodem_rx_open`, a profile with `levels == 4`,
`shape == AIR_SHAPE_C4FM` and `shape_param == 20` selects `AIR_SOFTMODEM_LSM_AUTO` when the option is 1, else
`AIR_SOFTMODEM_LSM_LEGACY`; every other profile selects LEGACY. `air_softmodem_rx_lsm` accepts only `m != NULL`, a
capable 4-level C4FM-20 profile and mode in `0..2` (legacy, force, auto). In LSM mode the soft slicer uses threshold
`LSM_THR = (AIR_SOFT_OUTER * 23 + 15) / 30`; the framer (`air_framer.c`) uses `LSM_SLICE_NUM/DEN = 23/30` for data
symbols when the chunk's `lsm` bit is set. The automatic detector latches only while `locked`, `since_sync <= 96`,
after at least `n = 48` samples, when the inner window (`LSM_MID_LO = 5/12` to `LSM_MID_HI = LSM_THR` of
`AIR_SOFT_OUTER`) holds at least 20% and the near-zero window (`|v| < 24`) at most 12%; `m->lsm_det` packs four
counters in 6/6/4 bits. Carrier offset `lsm_dc` is clamped to `±LSM_SCALE_MAX = ±16*AIR_SOFT_OUTER` and timing
accumulator `lsm_tacc` to `±4*LSM_TIME_STEP`; timing sub-step `sub` stays in `-8..8`. The DM-36 board defines
`dm36_copy = HRC_BASEBAND(3200u, {47,-3033,4342,14116,1035,1561,-2847,1161}, 8, 3)` as `board.baseband` and, through
`BOARD_RX_COPY` in `boards/dm36/pins.h`, as `dmr_board.copy`; the DM-32 keeps its own `dm32_copy`
(`HRC_BASEBAND(3200u, {-711,2291,-7732,26366,-3784,54,342,-442}, 8, 3)`) unless a board defines `BOARD_RX_COPY`.

The measured receive-copy result in `docs/spec/hardware-dm36.md` 8.3 is from a 20 s live P25 simulcast (LSM/CQPSK)
control-channel capture: flat copy about 16% of TSBK blocks valid, the DM-32 inverse about 3%, and `dm36_copy`
46–50%; the filter was fitted with a temporary FD6818 AF level B2F4 while the board's DMR setting remains B2F8.

**Precondition.** `CONFIG_AIR` is set; the board's receive copy has been opened and a profile with soft symbols is in
use. For the auto slicer, the P25 C4FM profile has 4 levels and shape parameter 20. For the DM-36 filter, the board is
`dm36` (`BOARD_RX_COPY` defined, `dm36_copy` linked from `board.c`); for the DM-32, `BOARD_RX_COPY` is not defined.

**Effect.** On the DM-36, a P25 conventional or trunked C4FM carrier can be received with the calibrated inner-level
threshold, a 0.95-symbol matched filter (`fs -= (oldest + y) >> 3` while `lsm_on`), and decision-directed carrier and
timing tracking; the automatic detector latches LSM on a locked compressed-inner signal and clears it when the sync
lock ends. The framer verifies sync patterns with the legacy 2/3 fit and `slice_at(..., 2, 3)`, but slices LSM data
symbols at the fixed 23/30 of `AIR_SOFT_OUTER` using the sample value without the fitted offset, so the compressed
inner eye is not mis-sliced by the legacy 2/3 threshold. On the DM-32, `lsm_mode` is LEGACY, `lsm_on` is false, the
auto detector, matched-filter branch, tracking loops and 23/30 slicing are not taken (`fs == acc`), and the DM-32
receive copy is the unchanged `dm32_copy`. The one shared slicer change on the non-LSM path is the phase-slip wrap:
for C4FM and H-DQPSK symbols with `|v| >= SLIP_WRAP` (4.5 level units) the 8-bit two's-complement wrap
`v = ((v + 128) & 255) - 128` is applied before the existing ±127 clamp, so a discriminator slip on a phase-step
signal lands back on a valid symbol instead of clipping. That wrap is part of the shared P25 C4FM/CQPSK fix and
therefore also applies to DM-32 legacy P25 C4FM and Phase 2 H-DQPSK; values below `SLIP_WRAP` are unchanged.

**Proof.** `lsm_mode` is set once from a compile-time option and profile fields; `air_softmodem_rx_lsm` rejects
non-capable profiles and modes above 2, so no other profile can enter the LSM branch. All LSM state is fixed fields in
`air_softmodem_t`; `hal/hal_air.h` adds the `air_chunk_t.lsm` bit the soft modem fills in `flush`; the detector
counters are packed in a 16-bit field with saturating increments (6/6/4-bit masks), the
carrier and timing accumulators are clamped by `fxp_clamp`, and `sub` moves by at most one step per symbol with guards
`m->sub < 8` / `m->sub > -8`, so the state is bounded and the per-sample loop has no allocation. The `lsm_on` branches
are all guarded by that single flag: when it is 0, the matched filter is skipped, the slip wrap applies only to the
C4FM/H-DQPSK shapes and is bounded (wrap then clamp to ±127), `flush` and `slice` use the legacy 2/3 threshold, and
the chunk's `lsm` bit is 0. The slip wrap's bounds are `SLIP_WRAP = 3/2 * AIR_SOFT_OUTER`, the wrap maps into
`-128..127` and the following clamp into `-127..127`, so no value can leave the `int8_t` soft range and no symbol
below 4.5 units is touched; checking the DM-32 build confirms `CONFIG_P25_LSM_AUTO = 0` leaves `lsm_mode` LEGACY and
all LSM branches dead there, with only this bounded wrap and the legacy slicer active. The receive copy is a
compile-time constant selected per board (`BOARD_RX_COPY`), applied only where the air provider opens its receive
path and never in a transmit function; the DM-36 board defines `BOARD_EXTERNAL_DESCRIPTOR` and previously compiled no
copy (the guard was `!defined(BOARD_EXTERNAL_DESCRIPTOR)`), while now `BOARD_RX_COPY` in `pins.h` makes `dmr_board.copy`
point to `dm36_copy` from `board.c`; the DM-32 does not define `BOARD_EXTERNAL_DESCRIPTOR` or `BOARD_RX_COPY`, so its
`dmr_board.copy` stays `dm32_copy`. `filtered(m, fs, ...)` is moved inside the non-FIR branch but `fs == m->acc`
whenever `lsm_on` is false, `m->fir` still receives `filtered(m, m->acc, ...)`, so the DM-32 filtered values are
identical. DM-32 check: the firmware builds and the host air tests run with the same legacy path; the only DM-32
receive-path changes from 58.1 are the bounded slip wrap for C4FM/H-DQPSK and the unchanged `dm32_copy` selection.

**What it does not touch.** Transmit modulation and PA keying; DMR, NXDN and FM receive paths; the DM-32's
`dm32_copy` coefficients or DMR tuning; P25 voice decoding/IMBE; codeplug records or keys; encryption; registration or
affiliation (still receive-only by default). The DM-32 does not get the LSM slicer or auto detector in a production
build.

**Interaction.** `flush` sets `c.lsm = m->lsm_on` in each `air_chunk_t`; `air_framer_rx` copies it to `fr->lsm`, and
`slice` uses the 23/30 threshold while `sync_soft_errs` keeps the legacy `slice_at(..., 2, 3)` fit for sync matching;
`rescale` still converts soft symbols using the fitted level/offset. `p25tool disc` can
force `--lsm`, `--auto` or `--legacy` after `air_softmodem_rx_open` for bench captures. `air_softmodem_rx_reset`
clears the detector/tracking state and returns `lsm_on` to the FORCE value of the configured mode (0 for AUTO); the
known-retune path of 58.2 keeps the latent state deliberately.

### 58.2 P25 follow, retune and bounded probe

**Statement with bounds.** `radio_p25.c` keeps `tune_cur_hz`, reset to 0 at `radio_p25_begin`. On each follower tune
request, `same_hz = tune_cur_hz != 0 && hz == tune_cur_hz`; `tune_cur_hz` becomes `hz`. With Phase 2 receive built in,
`same_p1 = same_hz && !was_p2 && slot == 0xFF`; without it, `same_p1 = same_hz`. A same-frequency Phase 1 request
only calls `p25_engine_set(&m->eng, &c)`; any other request retunes the receiver (`board.radio->rx`), reopens Phase 2
or restarts Phase 1 and calls `p25_engine_retuned`. In `p25_follow.c`, a rejoin look (`f->probed`) is refused when
`f->probe_n >= 2` or before `P25_FOLLOW_PROBE_GAP_MS`; `probe_n` is a `uint8_t` that increments on `LEAVE_PROBE`
(saturating at 255), resets on any other leave, and resets when a non-look call is followed. Skipping an encrypted
call clears `probed` and `probe`, and a second channel of a `GRP_V_UPDT` grant is considered only when `ch2 != ch`
or `tg2 != tg` (`ch2`/`tg2` are the grant's existing 16-bit fields).

**Precondition.** A P25 trunked conventional/trunked follower session has begun (`radio_p25_begin`); the follower is
in control or voice state and receives a grant or update block. The Phase 1/Phase 2 selection and the band/listen
checks are unchanged.

**Effect.** Repeated tune requests to the frequency already tuned (for example a control-channel update or a
same-frequency voice grant) keep the running sample stream and settled front end instead of restarting the modem;
a changed frequency retunes and restarts as before. After a call is left on a probe with no voice, at most two probe
looks are made for that call; the count resets on a real call or another kind of leave. An encrypted call's skip no
longer leaves stale probe flags, and a two-channel update naming the same channel/talkgroup is not considered twice.

**Proof.** `same_hz` compares the request's `hz` with the previous tuned value; `tune_cur_hz` is updated to `hz`, so
the next request is compared with this one, and it starts at 0 so the first request is always treated as a change.
`same_p1` requires `same_hz`, `!was_p2` and `slot == 0xFF`; the same branch only calls `p25_engine_set`, which
cannot tune the board or reset the stream, while the alternative branch contains exactly the pre-existing retune,
Phase 2 reopen and `p25_engine_retuned` calls. `probe_n` is incremented only in `leave` when `why == LEAVE_PROBE`
with a `< 255` guard, reset to 0 in the other `leave` paths and on a non-look follow in `consider`; the rejoin test is
the existing boolean with `probe_n >= 2` added, so after two failed probes it returns false just as when the gap
has elapsed, bounding probe looks to at most two per left call. The `ch2` test adds a comparison of existing grant
fields before the second `consider`; no index or count changes. The DM-32 and DM-36 share this code (no board guard).

**What it does not touch.** P25 tuning frequencies and modulation; voice decode; grant/denial service logic (the
`acc_grant` path is unchanged); receive-only defaults and transmit refusal; encrypted-call handling other than the
cleared probe flags; the P25 engine's own state machine; no codeplug key or setting is added.

**Interaction.** On a retune, `hrc7000_air_rx_restart` moves the ring tail to head and sets `retune`; `take_half`
records `retune_half` for the next half, and `rx_samples` calls `air_softmodem_rx_retuned` instead of
`air_softmodem_rx_reset` for a retune half while still resetting for a gap half. `air_softmodem_rx_retuned` accepts the
new sample time and sets `gap = true`, so filters, timing, carrier loop and the LSM latch remain settled while the
framer still receives a gap and starts clean. The host stand-in in `tests/host/hrc7000AirTest.c` implements
`air_softmodem_rx_retuned` and checks that `hrc7000_air_rx_restart` marks the next half as a retune (not a reset) at
that half's sample time. The former `grant_log` callback and `p25g` dlog lines in this path are removed in 59.1; the
hold branch kept in `consider` is semantically identical to `group_wanted`'s existing hold rule.

### 58.3 Paging fallback and the shared prompt FIFO/mixer DAC route

**Statement with bounds.** `BOARD_PAGE_TX_TONE` is 0 by default in `boards/dm32/radio_dm32.c` and 1 in
`boards/dm36/pins.h`. `hrc_afsk.c` `tx_gen_start(gen, ctx, flat)` returns false when `modem == NULL`, `busy` or
`gen == NULL` or when `flat && hooks->page_tx_tone`; paging calls it with `flat = true`. On the DM-36, `page_start`
falls back from a refused PCM start to `page_tone(0)` (`chain_tone` on the board's `tx_tone`, the modem's DTMF
tone generator), which stops near 1.5 kHz deviation (the 12.5 kHz page level, short for 25 kHz) as recorded in
`docs/spec/paging.md`. On the DM-32, `afsk_tx_route` now calls `hrc7000_codec_dac_to_tx(&modem, true)` before
`ring_play()` and `hrc7000_codec_dac_to_tx(&modem, false)` after stopping, replacing the removed
`hrc7000_codec_mute(&modem, on, false)`; its PCM page path remains available. `page_start` and `page_end` both clear
`sm->press_toned`.

**Precondition.** An FM page is requested on an FM channel with transmit allowed and no page active; the board has
`board.afsk != NULL` and a `tx_gen_start` handler (DM-32 and DM-36 share the HR_C7000 platform). DM-36 has
`BOARD_PAGE_TX_TONE = 1`; DM-32 leaves it 0.

**Effect.** On the DM-36, a flat PCM page request is refused before any route or generator state changes, and the
page falls through to the board's `tx_tone` chain; the page still keys under the same refusals and timing, with
`page_pcm` false and the tone chain handling pauses. On the DM-32, pages continue through the 8 kHz PCM generator but
the prompt-FIFO DAC is routed to the FM modulator for the transmission, so the tones reach the modulator through the
codec mixer while the ADC zeroing keeps the microphone out. A page's start and end leave no stale `press_toned`
state for the next FM key-up.

**Proof.** `tx_gen_start` evaluates its refusal before `route(true)`, `busy` and any timer/state write, so the false
return has no side effect; `page_start` tests the return of `tx_gen_start` and only on success sets `page_pcm`,
`page_on`, counters and `page_at_ms`; on failure it reaches `page_tone(sm, 0)`, which calls `tx_tone`/`chain_tone`,
and if that fails releases any page keying as before. `BOARD_PAGE_TX_TONE` only adds the `page_tx_tone` field when 1
and leaves it zero-initialized when 0, so the DM-32 test path and `flat` MDC/NXDN/APRS calls behave as before. In
`afsk_tx_route`, the `on && (!transmitting || mode != RADIO_MODE_FM)` guard precedes all writes; turning on enables
the DAC-to-TX mix before `ring_play()` and turning off disables it after `ring_play()`, matching the route's return
value. The removed mute was replaced by the codec ADC zeroing noted in the code, so the microphone path is still
suppressed while the DAC mix is enabled. `press_toned` is cleared on both page boundaries without touching `ptt`,
`page_keyed`, `page_on` or the page segment array, so the page state machine's exits remain as in `paging.md` 3.

**What it does not touch.** DMR, NXDN or P25 pages (still unimplemented); tone frequencies, durations, lead-in/gap
settings, amplitudes or sidetone rules; channel/zone data; receive; DM-36 DMR audio and FM voice routes except the
shared DAC mix fix on the DM-32. The `page_tx_tone` refusal is flat-only, so APRS/MDC/NXDN generator calls that pass
`flat = false` keep their previous acceptance. On the DM-32 the shared `afsk_tx_route` now also enables the DAC-to-TX
mix for every FM PCM transmission that uses it (the intended shared prompt FIFO/mixer fix), and `hrc7000_codec_mute`
is no longer called there; the ADC zeroing inside `hrc7000_codec_dac_to_tx` keeps the microphone out of that mix.

**Interaction.** `BOARD_PATH_PIN_BY_MODE` is 1 on the DM-36 (so the `PIN_MIC_PATH` write is skipped) and 0 on the
DM-32 (so the path pin is still written). The `page_pcm` timer path (`page_poll`) and the `tx_stop` route end remain
the same; the `press_toned` clear connects the page to the PTT press-tone state in section 2. Tests:
existing `radioFeaturesTest` `test_page_keying` and `test_page_sidetone` (both DM-32 default board); DM-32/DM-36
firmware builds.

### 58.4 DM-36 bring-up docs, hardware-facts worksheet and backup checker

**Statement with bounds.** `docs/testing/dm36-bringup.md`, `docs/testing/dm36-hardware-facts.md`,
`docs/spec/hardware-dm36.md` (8.3 and 11), `docs/testing/README.md`, `docs/spec/paging.md`,
`docs/spec/radios.md`, `docs/user/04-programming.md`, `README.radiofoundry.md`, the GitHub issue/PR templates and
`tools/check_backup.py` are documentation/tooling changes only. `tools/check_backup.py --board ID PROGRAM.bin
DATA.bin (--probe PROBE.txt | --jedec JEDEC)` reads local files only; it loads the board's `board.toml` and flash map,
checks the program and data backup sizes (`progmem`, `backup.spi_size`), parses a 6-hex-digit JEDEC ID (preferring a
`q128 JEDEC` line in probe text and refusing conflicting IDs), scans calibration pages at 4 KiB steps from `0x1000`
to `calibration.area` for last byte `page_id`, and checks every `[[flash.protect]]` range against the backup,
overlaps between ranges, overlap of a protected data range with `openfw_eeprom..openfw_end`, and that a found
calibration page lies in a protected range. Exit status is 0 only when every check passes; `--self-test` runs
synthetic cases.

**Precondition.** The user has read-only program and data flash backups and either a saved `stubtool --probe`
output containing the q128 JEDEC ID or an explicit `--jedec`; the board exists in `boards/<id>/board.toml`. No radio,
serial port or repository file is written.

**Effect.** The DM-36 first-contact plan and hardware-fact worksheet are available in the testing docs and linked
from the testing index and hardware page; the backup checker reports PASS/FAIL rows and a non-zero exit on a size,
JEDEC, calibration, protected-range or open-firmware-overlap mismatch. No firmware or CPS behavior changes.

**Proof.** The script imports only `boards` from `tools/`, uses `open(..., 'rb')` for the backup and probe files, and
has no serial, USB, network or write call; all ranges are bounded by `len(data)`/`len(program)` before slicing
(`a + CAL_PAGE_SIZE <= len(data)`), JEDEC parsing removes non-hex characters and requires exactly 6, and the
calibration loop advances by a positive fixed step `CAL_PAGE_SIZE = 0x1000` from `CAL_FIRST = 0x1000` to `area`, so
it terminates. The self-test covers a clean synthetic backup, missing/wrong JEDEC, short backups, a moved
calibration page, missing calibration page, calibration outside protection and a protected range overlapping the
open-firmware region. `tools/bench/p25/p25tool.c` only adds the `--lsm`, `--auto` and `--legacy` switches to its `disc`
command after `air_softmodem_rx_open`; it is a bench tool, not part of a production image. The imported files
contain no codeplug or private backup data.

**What it does not touch.** Firmware behavior, radio state, codeplug files, existing boards' flash maps, CPS
behavior; no private handset data is committed (backups stay outside the repository as the docs require).

**Interaction.** The checker reads the DM-36 facts from `boards/dm36/board.toml` (`progmem 0x100000`, data flash
`0x1000000`, JEDEC `852018`, calibration area `0xC9000`, page id 2, protected ranges, open-firmware region
`0x700000..0xE00000`); the bring-up plan's steps A–E and the worksheet's items 1–15 point to the same checks.

### 58.5 CPS Transfer tab

**Statement with bounds.** `desktop/cps/static/js/codeplug/transfer.js` exports `fitForTarget(m, limits = LIMITS)`,
which trims the working model in place: channels whose integer number is `< 1` or `> channels`, and channels past
the target's channel count, are dropped; contacts, RX lists, DTMF contacts and APRS configurations with an integer
number outside `1..max`, or past their maximum, are dropped; each RX list's contacts are truncated to
`rxListContacts`; zones past `zones` are dropped; each zone's channel list is truncated to `zoneChannels` and then
its talk group channels (`isTalkGroupChannel`) to `zoneGroups`, keeping non-talk-group channels; scan lists past
`limits.scanLists` (default `SCAN_LISTS_MAX`) are dropped. `remove()` clears references to every dropped record.
`keepForTransfer(want, have)` preserves the target's identity blocks (`IDENTITY`), the quick-key/boot/PIN block
(`TARGET_BLOCKS = [[0x7518, QUICK_KEYS + 20]]`), the identity settings keys and `TARGET_ONLY_KEYS` (audio, display,
night, home/splash, UTC, extras, talkgroup display and FM broadcast presets/last station), leaving a newer-version
settings area untouched. The Transfer tab in `editor/app.js` adds `readSourceRadio = readRadio({disconnect: true,
pick: true})` (drops the connection before and after the read and always opens the port chooser) and `transferRadio`
(drops any open connection, connects with `pick: true`, then `planWrite("transfer")`). `planWrite("transfer")`
rejects with the problem list if any validation error exists, deep-copies the source model with
`decode(encode(S.model))`, fits the copy, encodes it, applies `keepForTransfer`, and forces the kept image to be the
plan; confirming writes that kept image and loads `decode(want)` as the editor model. `desktop/buildlib/build.py`
puts `dm32`, `dm36` and `dm1701` in `data/radios.json`/editor screens (`W2_EDITOR_RADIOS`) while radio pages and
install offers remain `self.boards = [dm32]`.

**Precondition.** The editor holds an encodable model (no validation errors), the target radio has been read into
`c.image`, and the target model limits are `LIMITS`/`SCAN_LISTS_MAX`. The target radio's own hardware blocks are
present in `have.bytes`.

**Effect.** A codeplug can be copied from a source radio (or opened file) to a target radio through the Transfer
tab; records the target cannot store are dropped before encoding and the dropped counts are shown; the target's
name, DMR ID, boot text, button/PIN block and audio/display/FM settings stay its own; cancelling the dialog leaves
the source codeplug unchanged; after the copy the editor shows the target image. DM-36 and DM-1701 are present in
the editor radio list for model detection and transfer (the DM-36 later also gets a bundled firmware offer in the
CPS flasher; section 61).

**Proof.** Every trimming operation only slices a list or calls `remove(m, table, list)` for records past a numeric
limit; list lengths strictly decrease when changed, so `fitForTarget` terminates and is bounded by the input model
sizes. `remove()` clears references to removed records, so the trimmed model still encodes; `changed` is true iff at
least one dropped count is positive. `keepOwn` clones the image, copies exact byte ranges from `have` and replaces
the listed settings keys only when the settings area state is not `newer`, so the target's identity/hardware bytes
cannot be overwritten by the source; `transfer` forces `keep = true`, and `writeChosen(..., transfer)` writes
`want` (the kept image) then loads its decoded form, never re-encoding the untransformed source. `planWrite`
fits the deep copy before the dialog, so the source `S.model` is only read until the dialog is confirmed.
`readSourceRadio` closes the connection before `connect({ pick: true })` and after the read, so the port chooser is
fresh and the source port is released. `build.py` filters `editor_boards` for `json_data` and images but keeps
`self.boards` limited to `W2_RADIO` for radio pages/install offers; `W2_RADIO` remains `dm32`.

**What it does not touch.** Normal Write to Radio still uses `keepIdentity` with its optional checkbox; codeplug
record formats/keys and firmware are unchanged; DM-36 flashing/install support is not added by the editor radio
list; no web CPS, encryption or Lab2.0 content; other radios' pages are not added.

**Interaction.** `editor/app.js` registers `transfer` in `TABS` and the Programming navigation group; `transfer.js`
imports `LIMITS`, `SCAN_LISTS_MAX` and `remove`/`isTalkGroupChannel` from the existing model modules;
`transport.js` builds `keepForTransfer` on the same `keepOwn` used by `keepIdentity`. Tests:
`desktop/test/transfer.test.mjs` (fitForTarget limits/reference clearing and keepForTransfer identity/buttons/PIN/
hardware preservation) and the existing editor/w2wfp suites.

## 59. P2.5.0: debug instrumentation removed and release metadata

### 59.1 Production build debug instrumentation removed

**Statement with bounds.** No build option existed to compile out the silo bring-up instrumentation, so it is
removed from the production tree. The removed objects are: `g_fr_dbg[32]` and every write in `core/air/air_framer.c`
(`slice`, `sync_match`, `air_framer_rx_reset`); `g_sm_dbg[32]`, `g_rst_dbg[8]` and `g_tune_dbg[8]` and all their
writes/read-modify-writes in `core/air/air_softmodem.c`, `drivers/modem/hrc7000/hrc7000_air.c` and
`core/radio/radio_p25.c`; `g_p25cap[8000]`, `g_p25cap_arm`, `g_p25cap_idx`, `g_p25cap_done` and the capture block in
`rx_samples` in `drivers/modem/hrc7000/hrc7000_air.c`; `trunk_grant_log`, the `dlog("p25g ...")` line, the
`debuglink/dlog.h` include, the `p25_follow_hooks_t.grant_log` field, the `grant_log` helper and its calls and the
`P25_GRANT_R_*` reason enum in `core/radio/radio_p25.c`, `core/p25/p25_follow.c` and `core/p25/p25_follow.h`. The
imported tree has no separate `tx_stop` capture branch; the only `g_p25cap` reads/writes were the `rx_samples`
capture block, and all `g_p25cap*` references are removed. After the removal, `rg` finds zero occurrences of these
names outside documentation (the proof sections here name them).

**Precondition.** A DM-32 or DM-36 production build of the tree after 58; `CONFIG_DLOG` may be 0 or 1 (debug link)
for other modules.

**Effect.** The firmware no longer reserves the 16,000-byte `g_p25cap` buffer or the debug counter arrays, and the
receive interrupt/task paths no longer perform the diagnostic stores, read-modify-writes, sample-copy loop or
per-grant callback/dlog call. The DM-32/DM-36 receive and transmit behavior is otherwise exactly the code of 58:
LSM/legacy selection, retune/probe decisions, paging fallback, DAC route and all channel/filter logic are untouched.

**Proof.** Every removed statement is either an assignment/increment of one of the removed diagnostic globals or a
call to `grant_log`/`dlog` whose only effect was formatting a diagnostic line; none of the enclosing conditions or
return values changes. In `air_framer.c`, the two `g_fr_dbg` blocks in `slice` are pure writes, `g_fr_dbg[16]++`
preceded an unchanged `return false`, `g_fr_dbg[12..14]` were pure writes before the real tracking update, and the
reset writes were pure. In `air_softmodem.c`, the removed `g_sm_dbg` writes surrounded real assignments
(`m->lsm_on = ...`, `m->lsm_det = ...`, the auto-latch `m->lsm_on = 1`, the LSM clamps) without altering them; the
`d > HOLE_US` branch still calls `air_softmodem_rx_reset(m)`; the `g_rst_dbg` writes were pure. In
`hrc7000_air.c`, the removed `g_rst_dbg`/`g_tune_dbg` increments were pure; `dropped` was used only by the removed
`g_tune_dbg[7]` write, so its declaration is removed with unchanged `a->tail = a->head` and `a->retune = true`; the
`rx_samples` capture condition and copy loop ran only when the removed debugger-armed flags were set and had no
effect on `air_softmodem_rx`, stats or tail update. In `radio_p25.c`, `trunk_grant_log` only called `dlog` with
`CONFIG_DLOG` semantics, `follow_hooks` now has the three real hooks (tune, fallback, send), and the removed
`g_tune_dbg` stores in `trunk_service` left `same_hz`, `same_p1`, `tune_cur_hz` and the retune branches intact. In
`p25_follow.c`, every removed `grant_log(...)` call was a side-effect-free callback invocation; the surrounding
`if` conditions and `return false`/`break`/follow logic are unchanged, the hold branch kept in `consider` returns
`false` where `group_wanted` would return `false`, and the real `probe_n`/`probed`/`ch2` changes remain. The
`p25_follow_hooks_t` initializers in `radio_p25.c` and `tests/host/p25TrunkTest.c` use three fields, matching the
new struct. Therefore deleting the diagnostic objects cannot change any decision, sample, frame, tune or keying.

**What it does not touch.** The debug link's own `dlog()` ring and debug facilities in other modules; the receive
LSM/CQPSK algorithm of 58.1, the retune/probe logic of 58.2 and the paging/route logic of 58.3; transmit/PA paths;
codeplug format; build options or feature flags. The 16 KB `g_p25cap` buffer is not referenced by any codeplug or UI.

**Interaction.** `p25_follow_hooks_t` is constructed only in `radio_p25.c` and `tests/host/p25TrunkTest.c`; both
use three-field initializers. The `g_tune_dbg` externs/definitions were shared across `air_softmodem.c`,
`hrc7000_air.c` and `radio_p25.c`; all three are updated together. No board config, link map, debug-link command or
`CONFIG_*` symbol references the removed names.

### 59.2 Version, DM-36 listing and release notes

**Statement with bounds.** The desktop app metadata is `desktop/package.json` version `2.5.0` (and the root/package
entries in `desktop/package-lock.json`), with the description naming both DM-32UV and DM-36; the CPS version stamped
by the release workflow is `${GITHUB_REF_NAME#[vP]}` from tag `P2.5.0`, i.e. `2.5.0`, producing the `2.5.0` installer
and portable names. Firmware identity is tag/commit-driven: the image carries the tagged commit in `RFOUNDRY_GIT`
and the workflow generates the CPS bundled-firmware record with `git describe --tags --always` (which is `P2.5.0` on
the release tag) and the release tag names the release; the Makefile has no hardcoded firmware release version to
bump (legacy `P*` tags do not match its `vYY.M` release-name pattern, so `RFOUNDRY_RELEASE` stays empty as it did
for P2.4.1). `docs/spec/radios.md` lists the Baofeng DM-36 as `Supported
([dm36-bringup.md](../testing/dm36-bringup.md))`, and `README.md` lists the supported radios as the Baofeng DM-32UV
and Baofeng DM-36 (with the Retevis RT50 still planned). The `P2.5.0` GitHub release notes use the P2.4.0/P2.4.1
format: `What's new:`, short plain paragraphs, a download line, and the Ko-fi line `https://ko-fi.com/w2wfp`, without
website or update-check mentions; they state that the DM-36 is now supported and working and list the CPS Transfer
tab, the paging fix and the Capacity Plus save fix.

**Precondition.** Release tag `P2.5.0` on `main` at the release commit; a clean tree; the release workflow builds the
DM-32 and DM-36 images and both desktop programs.

**Effect.** Package metadata, installer names and About/version output report `2.5.0`; the firmware builds on both
DM-32 and DM-36 with their board definitions; docs list DM-36 as supported; the release page carries the prepared
notes and the six asset names described in section 60 (two firmware `.bin` files, Setup/Portable `.exe`, arm64/x64
`.dmg`).

**Proof.** `rg` over product metadata finds `2.5.0` in `desktop/package.json` and both root entries of
`desktop/package-lock.json`; the workflow strips the leading `P` from `P2.5.0` to get `2.5.0`; the Makefile derives
`RFOUNDRY_VERSION` from the commit and does not hardcode a product version, so no firmware source constant is left
at 2.4.x. The checked-in `desktop/cps/static/firmware/bundled.json` is the build record from an earlier build (P2.4.0
at the P2.4.1 tag too); the release workflow overwrites it from the freshly built DM-32 and DM-36 images and the tag
before building the CPS, so the shipped apps carry the P2.5.0 record. Remaining `2.4.0`/`2.4.1` strings are test fixtures
using P2.4.0 as sample input and historical spec examples (sections 17/57, updater examples), not product version
fields. The release body is written in the same structure as P2.4.1 and the docs rows are literal edits to the
supported-radio tables. No earlier release is modified.

**What it does not touch.** Test fixture version strings; historical spec sections; dependency versions; codeplug
formats; earlier GitHub releases; no website or update-check text is added to the release notes.

**Interaction.** `P2.5.0` is a `P*` tag so `w2wfp-dm32.yml` runs the release job (`startsWith(github.ref, 'refs/tags/P')`)
and the desktop jobs set npm to `2.5.0`; `check_no_web.py` requires release publishing only from such a version tag.
The docs link to `dm36-bringup.md`, which is present in `docs/testing/`.

## 60. P2.5.0: DM-36 firmware included in the release

**Statement with bounds.** The Baofeng DM-36 is a supported, released radio in RadioWorks P2.5.0: `boards/dm36/board.toml`
sets `[status] level = "supported"` and `release = "stable"`, and its `[flash] notice` says the radio is supported. The
`w2wfp-dm32.yml` workflow builds `BOARD=dm36` beside `BOARD=dm32` (default and stack check, published C-SKY image and
fallback), uploads `build/dm32/rfoundry_dm32.bin` and `build/dm36/rfoundry_dm36.bin`, and the release job attaches
`radioworks_dm32.bin` and `radioworks_dm36.bin` with the four CPS assets to the existing `P2.5.0` release. The `P2.5.0`
tag points at the commit with these changes. No firmware source, feature switch or version number (still 2.5.0)
changes; the CPS bundling and radio-selection change is in section 61.

**Precondition.** The `P2.5.0` tag is moved to the commit; `boards/dm36/board.toml` is a supported/stable registry entry;
the release workflow builds both DM-32UV and DM-36 images with the same C-SKY toolchain and stack check.

**Effect.** The release assets include `radioworks_dm36.bin` beside the existing five assets, and the generated radio
tables and `README.radiofoundry.md` list DM-36 as supported with the supported status mark; `docs/user/23-radios.md`
and the release notes say DM-36 is supported and its firmware is included.

**Proof.** `tools/boards.py list --toolchain csky --release stable` selects `dm32` and `dm36`; the workflow firmware job
builds and uploads both `rfoundry_dm32.bin` and `rfoundry_dm36.bin`, and the release job copies both to
`radioworks_dm32.bin` and `radioworks_dm36.bin`; `tools/boards.py json --for rfoundry --check
tools/rfoundry/rfoundry/registry.json` passes after regenerating the registry (dm36 `release` is `stable`);
`tools/boards.py docs --check` passes with the generated tables updated; `tools/w2wfp/check_no_web.py` passes with the
release still tag-gated. The release asset list from the workflow/API has the two firmware images and the four CPS
files.

**What it does not touch.** Firmware behavior and build options; numeric version strings (2.5.0); CPS application
logic (the later bundled DM-32UV and DM-36 changes are section 61); earlier releases; any Lab2.0, W2WFP25 or encryption code; web CPS.

**Interaction.** `w2wfp-dm32.yml` triggers on `P*` tags and updates the existing release with the same asset names plus
`radioworks_dm36.bin`; `tools/release_build.sh --toolchain csky` now includes dm36 because its release status is
`stable`; the DM-36 board tests and host tests are covered by the existing firmware and host test steps.

## 61. P2.5.0: CPS carries firmware for both DM-32UV and DM-36

**Statement with bounds.** The P2.5.0 CPS carries both release images, `radioworks_dm32.bin` and `radioworks_dm36.bin`,
in every desktop asset (Setup EXE, Portable EXE, arm64 DMG, x64 DMG). `w2wfp-dm32.yml` stages both images into
`desktop/cps/static/firmware/` and `tools/w2wfp/bundle_firmware.py` writes `desktop/cps/static/firmware/bundled.json`
as `rfoundry-bundled/1` with a top-level name/version/git and one `images` record per board (`dm32`, `dm36`) holding
`board`, `image`, `size` and `sha256`. On the existing `P2.5.0` release the workflow downloads the two release assets
and embeds those exact bytes (the firmware job's rebuild at the moved tag has a different embedded commit, so it is
not used for the assets); the release job uploads those same bytes again, so only the four CPS assets change. A tag
without a release yet uses the freshly built images. `desktop/package.json`'s electron-builder `files` includes
`app/**/*`, so both images and `bundled.json` are in all four packages; the portable EXE uses the same packaged `app/`
tree and needs no separate mechanism. The CPS version stays 2.5.0 and the firmware sources, board definitions and
version numbers do not change.

**Precondition.** Release tag `P2.5.0` points at the commit; the firmware job uploaded both `rfoundry_dm32.bin` and
`rfoundry_dm36.bin` from the same tag; the tag workflow rebuilds all six assets on the existing release.

**Effect.** The Install radio step offers the DM-32UV (first, the primary choice) and the DM-36, and does not offer the
editor-only DM-1701; choosing a card is required. The build step defaults to the bundled full image for the picked
radio (nothing to choose or build), and Install and Update load the record for that radio's board. A radio running
RadioWorks is auto-detected over USB by `Detect Radio` (RadioFoundry debug link probe, selecting the matching card when
the model answers); a stock radio is identified when its bootloader's ID string is read (`BFUV32-V2` -> `dm32`,
`BFUV36-V1` -> `dm36`). If neither answers the model, the user must pick one of the two cards; if the reported model
differs from the picked radio, the c7000 connect step stops before any write with `flash.err.wrong_board` or
`flash.c7.connect.wrong_radio` and nothing is written. The bundled loader checks the record's board matches the
selected radio's board, the size, the SHA-256 and `verify()` against the selected board before the image is accepted;
the write step rechecks the session's reported model before writing. The editor and Transfer tab keep their radio list
(`dm32`, `dm36`, `dm1701`). The two firmware release assets are byte-for-byte unchanged from the previous P2.5.0
release and the four CPS assets are replaced. The release notes say the CPS carries firmware for both radios and the
user selects the radio, in the `What's new:` paragraph style with the free-download and Ko-fi lines.

**Proof.** `tools/w2wfp/bundle_firmware.py` hashes each image into `images[board]`, and the workflow asserts both boards
are present in `bundled.json` and both image files are present before `desktop/build_app.py` and again in the app tree
handed to Windows and macOS. The desktop-app and release jobs fetch the existing tag's two release assets over the
public release URL for a tag build and log their SHA-256; on `P2.5.0` the release assets remain the original bytes. `desktop/cps/static/js/flasher/bundled.js` `normalizeBundled`/`bundledRecord` return a
record only when its `board` equals the selected board; `loadBundled` rejects a board, size, SHA-256 or `verify()`
mismatch; and `c7000ui.js` checks `c.model` before the write. Tests: `desktop/test/bundled.test.mjs` (both records,
legacy record, tool output hashes) and a `desktop/test/flasherpage.test.mjs` walk of both bundled radios with no
build-service request. `check_no_web.py`, `check_public.py`, `check_doc_links.py`, `desktop/test/run.sh` and
`desktop/build_app.py --strict` pass. The release asset hashes are checked after the tag run: `radioworks_dm32.bin` and
`radioworks_dm36.bin` remain `73f732506cc7d5d0243d6dd510f1df5d26c7eb0a388088a950ef85ea98702fd0` and
`7d979c2a9506b070a026cdcdf9bf8c7a9bfa859a76f62e7df3c4d2a80aa070dd`, and the four CPS assets change.

**What it does not touch.** Firmware source, board definitions and behavior; the amateur-band warning; codeplug/editor
and Transfer behavior; version number (still 2.5.0); Lab2.0, W2WFP25 or encryption code; web CPS; earlier releases.

**Interaction.** `w2wfp-dm32.yml` `desktop-app` stages the two images and record; `desktop` and `desktop-mac` check both
images are present before packaging; `release` uploads the same six asset names and its body is the plain release notes.
`desktop/buildlib/build.py` `W2_EDITOR_RADIOS` still supplies `radios.json`; the flasher filters to boards with bundled
records.


## 62. Identity fields: one column, editable, and the DM-36 name (bug report)

**Statement with bounds.** On public `main` f93cd510 the Identity panel's fields (`desktop/cps/static/js/editor/identitypart.js`,
moved out of `app.js` `identityPart`) render one field per line and every global and per-zone field edits the model.
The panel keeps `.form-grid ed-radio-form` for the shared field styling and adds `form-list`; `site.css` sets
`.ident-panel { grid-template-columns: minmax(0, 1fr); }` and `.ident-panel > .form-row { min-width: 0; }`.

**Precondition.** `identityPart({ S, t, change, refresh })` draws the Identity section; `S.model.general` and each
zone's `ident` follow w2wfp.md 50; `change(label, fn)` is one undoable edit and `refresh()` redraws the page.

**Cause.** The panel used only `.form-grid` (an `auto-fill` multi-column grid of `15rem` minimum tracks) while its
children were full-width `.form-row` fields with label, input and help. On public main that put the scope, ID and alias
fields side by side in narrow columns (3 columns at a 960 px panel: `ID applies to` | `DMR ID` | `Alias applies to`,
then `Talk alias` under the first), staggered by each row's help height. Public main's own stylesheet does not overlap
them at 1400 px (measured boxes: inputs at distinct `x`/`y`; no intersection), so the overlap in the E 2.5.0 screenshot
came from the E CPS's extra stylesheet or layout on top of the same markup. The shared cause is the multi-column
container for fields meant to stack, which the single-column `.form-list` / `.ident-panel` rule removes on both lines.

**Effect.** Each row spans the panel's column: Callsign, scope, ID, alias scope, alias, in that order. Each ID input
and talk alias has an `id` (`ident-id-<mode>`, `ident-alias`) and its label's `for` points to it, so a click on the
label or field reaches the input. P25 and MDC keep their decimal/hex format select and the other form beside the ID.
Per-zone scope shows the zone table with one editable ID and alias cell per zone; the global fallback stays editable.

**Proof (DOM and model).** For any mode `m`, the ID input's `change` handler calls
`parseIdentId(value, fmt, range.min, range.max)`; when it returns `{value:n}` it calls `put(n)`:
`dmr` writes `general.dmrId`, `mdc` writes `general.mdcId`, `nxdn`/`p25` write
`modeSettings[4 or 2].unitId`; a per-zone cell calls `put(z, mId, n)` writing `z.ident[mId]`. The alias handler calls
`identAliasOk(value, max)` and writes `general[<m>Alias]` (empty becomes `null`), or `z.ident[<m>Alias]` per zone.
`identitypart.test.mjs` dispatches these `change` events in the DOM and asserts the exact model fields. Encoding then
decoding the model returns the same fields (`encodeIdent`/`decodeIdent`, 0x8050-0x8058; checked for DMR, NXDN, P25,
MDC IDs, the DMR and NXDN aliases and the per-zone values), so a saved codeplug reloads the values. Setting a zone's
`ident` object replaces it, and `change` snapshots first, so `History.undo` restores `general`, `modeSettings` and each
zone's previous `ident`; the test checks the model and the redrawn input after undo. A read from the radio decodes the
same keys into the same model fields, and `identitypart` renders them unchanged (no conversion on display).

**DM-36 header.** Public main has no separate persistent model header in the editor; the connection chip, the toast
and the Connected radio list all use `c.radio.name`, chosen by `CpsSerial.identify` from `radios.json` `codeplug.names`
matched case-insensitively to `probe.board`. On the DM-36, `boards/dm36/board.c` reports `.name = "Baofeng DM-36"`, and
`radios.json`'s `dm36` entry has `name: "Baofeng DM-36"` and `codeplug.names` containing `"Baofeng DM-36"`; the match
is exact, so public main says `Baofeng DM-36` in the toast and status. The `Baofeng DM-32UV` label in the E screenshot
is not drawn by public main's editor, so no public header fix is made. `identitypart.test.mjs` checks the board name,
the radio entry and the name list agree.

**What it does not touch.** Firmware, codeplug keys or formats, save/read code, encryption, web CPS, Part 95, release
metadata or tags; other Radio tab forms. No translation keys or English strings change.

**Interaction.** Save and reload: `encode`/`decode` as in section 50. Undo/redo: one `change` per committed edit, with
undo restoring the old value and redraw. Read from radio: the identity keys decode into the same model fields, and the
form starts from them. Write: `keepIdentity`/`IDENTITY_KEYS` (transport.js) already include these keys, unchanged.
Tests: `desktop/test/identitypart.test.mjs` (the fields in the DOM change the model, global and per zone, survive
encode/decode, undo, and the DM-36 name check).

## 63. Write refused at 0x0 on a DM-32UV: report the real cause (bug report)

**Statement with bounds.** On public `main` 66970aa the Codeplug Editor reports every fast-protocol write failure as
`editor.radio_err.write_refused` with `addr: 0`, and the open-firmware CPS path reports a locked radio's refusal the
same way. The fix is in the editor only: `desktop/cps/static/js/codeplug/transport.js` (`writeError`,
`fastSession`, `writeSector`), `desktop/cps/static/js/editor/app.js` (`radioError`, `unlockRadio` /
`lockWithout`), `desktop/cps/static/js/codeplug/fakecps.js` (test radio lock), the four catalogs
(`desktop/cps/i18n/*.json`) and tests. Firmware, the radio write sequence and the wire bytes sent are unchanged.

**Cause.** `0x0` is not block 0. In `fastSession` every `FastError` from BEGIN, BLOCK, DATA, END or COMMIT was turned
into `TransportError("write_refused", { addr: 0, step })`, and BEGIN ran outside the `try`, so a BEGIN refusal escaped
as a raw `FastError`. `radioError()` maps a raw error with `status === 8` (DL_ST_LOCKED) to
`editor.radio_err.locked`, but the wrapped `TransportError` has no `status`, so a write on a radio whose codeplug
password guards writing (mode 2 or 3: the user chose "Read the codeplug without the password", or the 4 s unlock
session ended) showed "The radio refused to write the codeplug at 0x0. The codeplug on the radio may be incomplete.
Write it again...". That is exactly the screenshot: the read worked, the write was refused at BEGIN, and the message
pointed at block 0. The same placeholder hid a radio busy with a password conversion (DL_ST_BUSY, status 3), a
block outside what the radio serves (REASON.RANGE), a flash failure (REASON.FLASH), and a refusal at any real block
address. On the CPS path (`writeSector`, firmware without CPS_FAST) the reported address is the sector base, which is
0 for the first region; a write refused by the codeplug lock there also became `write_refused` at 0x0.

Block 0 is writable on the DM-32UV, so the write path does not send a wrong first block. `boards/dm32/board.c`:
`openfw_eeprom = 0x700000`, `openfw_flash = 0x720000`, `openfw_end = 0xEFB000`, settings `0x711000-0x719000`,
journal `0x719000-0x71A000`, staging 0 (no staging area), calibration 0, native `0xF00000-0x1000000`. In
`core/cps/cps_fast.c` `block_ok(0)` is true: `off < 0x10000` (EEPROM image) holds, physical `0x700000` is within the
16 MB chip, and `protected_area(0x700000, 4096)` is false because the sector lies below every protected area. The
DM-32UV has no staging area, so `stage_cap() == 0` and INFO lists no staging bit; `transport.fastWrite` uses a direct
session, whose BEGIN, BLOCK and END all succeed on a valid unlocked block.

**Effect and proof (mapping).** `writeError(e, addr)` maps one `FastError` (or CPS failure) to one `TransportError`:

| Failure | Result | Message | Proof |
|---|---|---|---|
| `DL_ST_LOCKED` status 8 (Begin/BLOCK/END) | `locked` (no addr) | password protected; connect again and type the password | `radioError` already uses `editor.radio_err.locked` for raw status 8 (Read, Security); the write now reaches it too |
| `DL_ST_BUSY` status 3 after FastLink's 5 s retry | `write_busy` | wait, then write again | FastLink.op only returns status 3 after its `until` window; `cp_lock_busy` (password conversion) answers BEGIN busy |
| `REASON.STORAGE` (2) | `storage_foreign` | run Write to Radio again and Prepare Radio | unchanged mapping, now with the block's address when known |
| `REASON.RANGE` (1) at a block | `write_range` with `addr` | wrong model, other radio's firmware or codeplug layout | `block_ok()` refuses a block only when the radio's map or protected areas differ from the image's |
| `REASON.FLASH` (9) at a block | `write_flash` with `addr` | turn the radio off and on, write again | END/commit flash failure; the address is the block whose write failed |
| any other reason | `write_refused` with `addr` | write again, check model and firmware, report | the address is set to the block `a` before `fl.write(a, ...)` |
| refuse at BEGIN or COMMIT (no block open) | `write_refused` without `addr` | `write_refused_start` (same steps, no address) | `at` is `null` before BEGIN and before COMMIT; `radioError` selects the no-address text |

`at` is set to the block's address at the top of each loop iteration and cleared before COMMIT, so every
`write_refused`/`write_range`/`write_flash` addressed to a block carries that block's image address, never a fixed
0. A refusal at block 0 still reports 0x0, and only then. `fastSession` wraps BEGIN in the same `try`, so a locked,
busy or refused BEGIN goes through the same table. `writeSector` asks `link.lockStatus()` after its retry:
`busy` gives `write_busy`; `locked` with mode bit 2 set (mode 2 writing, mode 3 both) gives `locked`; mode 1 (reading
guarded only) leaves writes open, so a refusal there is not reported as locked. A firmware without CPLOCK answers
null and the old `storage_foreign`/`write_refused` checks run.

**Interaction.** Read: `fastRead`/`cpsGet` are untouched; a raw `FastError` status 8 still reaches
`editor.radio_err.locked` in `radioError`, and a refused read is still `read_refused`. `fastOr` still falls back to the
CPS on `REASON.RANGE` during read and plan; a per-block `RANGE` inside a codeplug write is still collected in
`refused` and written through `writeSector`, whose refusals now use the same mapping. Write: the blocks planned,
their order, their bytes and the direct/staged choice are unchanged; only the catch and report changed. Write after
"Read the codeplug without the password" (mode 2): the connection remembers `lockWithout`, so the heartbeat no longer
re-asks for the password every quiet second; the write fails as `locked`, the error drops the connection
(`fail()` → `dropConnection()`), and the message asks to connect again and type the password. DM-36:
`boards/dm36/board.c` has the same direct fast write, no staging area and no lock area, so no DM-36 write can answer
DL_ST_LOCKED; its refusals still get the block address and cause (RANGE, FLASH, busy, generic). No DM-36 file changed.
Transfer tab: it calls the same `transport.write` (and `keepForTransfer` is unchanged), so a copied codeplug gets the
same mapping, including the target radio's lock and busy states. ID database writes go through the same
`fastSession`/`writeSector`, so a refusal there reports its (database) block address and cause.

**What it does not touch.** Firmware, `core/cps/cps_fast.c`, `core/cps/cps_openfw.c`, board flash maps and the write
sequence; codeplug keys and formats; Transfer fitting; Part 95; Lab2.0/E; encryption; version, release and tags; web
CPS.

**Checks.** `node --test desktop/test/codeplug.test.mjs desktop/test/diag.test.mjs
desktop/test/codeplug-lock.test.mjs desktop/test/transfer.test.mjs desktop/test/identitypart.test.mjs` against
`build/desktop-tests`: 64 tests, 64 pass. New tests: the `writeError` mapping table, a fast write whose BEGIN answers
DL_ST_LOCKED and a CPS write on a mode-2 locked `FakeCpsRadio` both throw `locked`, and a fast END refused with
REASON.FLASH reports the first block's non-zero address. `desktop/buildlib/i18n.py check()` returns `[]` (all four
catalogs carry the five changed/new `editor.radio_err` strings; the fork's pre-existing untranslated keys are
unchanged).

**Unconfirmed.** The user's radio state is not visible. A DM-32UV needs the CPS to confirm its firmware release and
features (CPS_INFO/VERSION, whether `CPS_FAST` is listed), whether a codeplug password is set and what it guards
(Security tab), and what the radio screen showed at the failure. Ask the user for those, a fresh read, and a Write
again: the new message now names the cause and the next step instead of 0x0.
