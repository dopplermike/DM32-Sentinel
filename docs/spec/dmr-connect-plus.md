# DMR Connect Plus (beta, receive only)

Status: **beta**. No public standard documents the Connect Plus air interface. The layouts below follow public
protocol notes, vendor material and forum capture reports (for example RadioReference sid 7720 pages and public
Connect Plus protocol summaries). Every bit marked beta needs a real capture before it is treated as proven.

## 1. System record and IDs

- Kind **7** (`CODEPLUG_KIND_DMR_CN`, short name `Con+`) and system type **7** (`CODEPLUG_SYSTYPE_DMR_CN`).
- Both ids are appended. Old ids 1–6 keep their meanings and are never reused. A kind 7 channel and a type 7
  system use the generic channel tag, system record and entry families, so readers that do not know id 7 keep them
  as unknown records instead of misreading them as another mode.
- `codeplug_kind_trunked(7)` and `codeplug_kind_group(7)` are true. A zone still holds at most 64 talkgroup
  channels and 100 channels in total; a system list holds at most 8 systems (`CODEPLUG_SYSTEMS_RUN`).

System block, little endian (`core/dmr/trunk/cn_plug.h`):

| Octet | Meaning |
| --- | --- |
| 0 | version 1 |
| 1 | options: 0x01 monitor, 0x02 private calls, 0x04 ignore colour codes |
| 2 | site count, 1..4 |
| site | site number 1..250, network ID u16 1..4095, colour code 0..15 or 0xFF any, LCN count 1..15, control count |
| row | LCN (1..15) with bit 7 = Ctrl, RX frequency u32 Hz |
| tail | talkgroup count 0..16, then 24-bit group addresses |

Malformed, short, overlapping or out-of-range blocks are refused whole.

## 2. Air interface (beta layouts)

- FID `0x06`; dedicated control timeslot per site.
- Short LC SLCO `0x0A`: network ID (12 bits) and site ID (8 bits): `net = ((p[0] & 0x0F) << 8) | p[1]`, `site = p[2]`.
  SLCO `0x09` appears on voice channels and is not a control-channel identity.
- CSBKO `0x01`, FID `0x06`: neighbour/idle report; carries network and site identity. Received site data updates
  the engine's current net/site and can lock a programmed site.
- CSBKO `0x03`, FID `0x06`: channel grant; beta capture-derived layout: 24-bit source, 24-bit group, 5-bit LCN,
  timeslot/individual tail. Exact tail bits need a real capture.
- Encryption is not broadcast on the control channel. The radio detects privacy from the voice LC/PI after tuning,
  marks the call encrypted, skips it and returns to the control channel. Encrypted calls are counted and shown as
  encrypted.
- Up to 15 repeaters/site; network ID 1..4095; site ID 1..250.

## 3. Engine (`core/dmr/trunk/cn_ms.c`)

- `cn_ms_start`: hunt the programmed sites' control rows, dwelling `CN_DWELL_MS` on each candidate.
- `cn_ms_slc` / `cn_ms_csbk`: validate net/site, lock the control channel, update received site data.
- Grant: map LCN to the current site's frequency; follow a listed group, any group in monitor mode, or a private
  call to this radio when enabled. Retune to the mapped frequency and timeslot.
- Follow: voice bursts on the call slot/colour code keep the call alive; inactivity, hang after a terminator, or
  the maximum call time returns to the control channel. Signal loss returns to the hunt.
- `cn_ms_encrypted`: skip the encrypted call, count it, mark the last call encrypted, return to control.
- No transmit API exists. PTT is refused in the radio core.

## 4. Proof as math

Let `S` be programmed sites, `|S| <= 4`, each with `L <= 15` LCN rows. All loops over sites and rows are bounded by
`CN_SITES_MAX` and `CN_LCN_MAX`, so hunt, parse and poll run in `O(|S| * L)` <= 60 steps and never read past
`CN_PLUG_MAX` bytes.

- **Dispatch invariant**: `cn_on`, `cp_on`, `t3_on` are mutually exclusive. Selecting a kind 7 channel calls
  `cn_channel`, which calls `cp_off` and `t3_off` before `cn_begin`. Selecting any other kind calls `cn_off`
  first. Hence at most one trunk engine is active: `cn_on + cp_on + t3_on <= 1`.
- **Grant mapping**: a grant with LCN `l` is followed only when `cn_lcn_freq(site, l)` returns a frequency;
  otherwise `grants_ignored` increments. Thus every tune target is a programmed row frequency of the current site.
- **Call timers**: a followed call leaves when `now - last_burst >= CN_INACTIVE_MS` or
  (`in_hang` and `now - term >= CN_HANG_MS`) or `now - call_ms >= CN_CALL_MAX_MS`. Every exit returns to
  control or hunt, so a call cannot hold the receiver forever.
- **Encryption**: `cn_ms_encrypted` is idempotent on a non-call state (returns false), increments encrypted count
  at most once per followed call, and leaves `CN_STATE_CALL` for `CN_STATE_CC`. No encrypted voice is decoded.
- **No transmit**: no engine action except `CN_ACT_TUNE` exists; `t3_ptt_down` denies when `cn_on`; channel kind 7
  defaults `tx = false`. Hence transmit events on Connect Plus = 0.
- **Zone bounds**: importing `N` talkgroups through `makeZones` splits at 64 talkgroups / 100 channels per zone;
  every inserted channel has kind 7 (`isTalkGroupChannel` includes 7), so the count invariant holds.

## 5. CPS and RadioReference import

- `desktop/cps/static/js/codeplug/mode_cn.js`: kind 7/type 7 fields, site/LCN/Ctrl table, 24-bit talkgroup table,
  always `noTx`, validation, block encode/decode.
- `mode_cn.js` is registered in `modes.js` and `kpg.js`; the editor shows the site table, talkgroup table,
  beta label, locked listen-only box and CPS protocol help.
- `rr.js` recognizes `DMR Motorola Connect Plus (TRBO)` as `cnplus`/`conplus`. Sid 7720 pages with multiple site
  cards, LCN/Ctrl rows, `T` and `T Enc` talkgroups and encrypted rows import as a type 7 receive-only system.
  Page channel numbers above 15 are renumbered 1..15 per site for the engine's 5-bit LCN; Ctrl marks are kept.
  Up to 4 sites and 15 LCN rows/site are kept, the rest counted in notes. `T Enc` rows are skipped by default and
  counted; zones split at 64 talkgroups/100 channels with a note.

## 6. What a real capture must confirm

1. SLCO `0x0A` byte layout for network ID and site ID (bits, endianness, FID placement).
2. CSBKO `0x01` neighbour/idle report field offsets and any neighbour list encoding.
3. CSBKO `0x03` grant layout: 24-bit source/group placement, LCN bit position, timeslot bit, individual/private bit.
4. Whether voice LC on Connect Plus needs a Connect Plus-specific FLCO/FID or standard DMR voice LC (`cp_lc`).
5. Encryption indication on Connect Plus voice LC/PI and timing before voice audio.
6. Control/voice colour code handling and whether any CC on site data applies to both slots.
7. Site ID range over 250 and multi-site roaming reports on real systems.
8. Any registration/hangtime or late-entry signalling needed for receive-only following.

Until those are confirmed, Connect Plus stays beta, receive only, and public only with zero encryption.
