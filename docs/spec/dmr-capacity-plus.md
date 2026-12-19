# DMR Capacity Plus and Linked Capacity Plus (mobile station, receive)

A radio on a MOTOTRBO Capacity Plus site follows the site's rest channel rather than a
control channel, as a Tier III radio follows a TSCC (dmr-trunking.md). Capacity Plus is
Motorola's single-site pseudo-trunking: up to 8 repeaters, all idle radios on one Rest
Channel, every call starting there, and the rest channel moving to another repeater when
a call takes the one it was on. Linked Capacity Plus is the same site logic across
several sites, each with its own rest channel.

No public specification describes the protocol on the air. Everything in this document is
field layouts read from recordings of real systems, and it says so where a field's meaning
is an inference. The engine is `core/dmr/trunk/cp_ms.c`, its tests are
`tests/host/cpTest.c`.

## 1. The logical slot number

Capacity Plus numbers its traffic as *logical slot numbers* (LSN), 1 to 16. LSN 2n-1 is
timeslot 1 of repeater n and LSN 2n is timeslot 2 of it. The codeplug's repeater n has a
receive and a transmit frequency; both timeslots are carried on that frequency pair, so two
LSNs always map to one repeater (`cp_lsn_chan()`).

When the system record has an explicit Linked Capacity Plus site list (6, 7), the LSNs are
**site-local**: the active site's entry gives `first` and `nrep`, and local repeater
`r` (1..`nrep`) is pool repeater `first + r - 1`. A local LSN whose repeater is past that
site's `nrep` has no pool repeater: it is counted in `unmapped` and not tuned.

| LSN | Repeater | Timeslot |
|---|---|---|
| 1 | 1 | 1 |
| 2 | 1 | 2 |
| 3 | 2 | 1 |
| 4 | 2 | 2 |
| … | … | … |
| 15 | 8 | 1 |
| 16 | 8 | 2 |

## 2. Finding and keeping the rest channel

A rest channel beacons every two seconds, and any of three messages names it. All of them
carry the rest LSN in five bits and the site number in five bits (a single site sends 0).

| Message | Where | Fields |
|---|---|---|
| Rest channel announcement | short LC, SLCO 15, marker `0x10` | byte 0 `0x10`, byte 1 bits 7-5 flags and bits 4-0 rest LSN, byte 2 bits 7-3 site, bits 2-0 reserved |
| Preamble | CSBK, CSBKO `0x3D`, FID `0x10` | payload byte 0 bit 7 data, bit 6 group, byte 1 blocks to follow, bytes 2-4 target address, byte 5 bits 4-0 rest LSN, bytes 6-7 source address |
| Site status | CSBK, CSBKO `0x3E`, FID `0x10` | payload byte 0 bits 7-6 segment, bit 5 timeslot, bits 4-0 rest LSN, bytes 1-7 activity |

A radio that hears none of these for `CP_NOSIG_MS` (5 s, more than twice the beacon
period) hunts again: it samples each repeater of the pool for `CP_DWELL_MS` (700 ms) in
number order until one names a rest channel. A rest LSN outside the programmed pool is
counted in `unmapped` and is not tuned.

With an explicit site list, the hunt samples only the active site's slice
`[first, first + nrep - 1]` and wraps inside it. A rest announcement naming a site not in
the list is counted in `offlist` and is not followed; one naming a listed site makes that
site active and maps its LSN through that site.

## 3. The site status and its activity stream

A site status can span up to 8 CSBK blocks; the segment field says where a block sits
(`0` a middle block, `1` the last, `2` the first, `3` the only one). The 7 activity octets of
each block are joined, then read as:

* a bank of 8 LSNs: one flag octet, then for each LSN whose flag bit is set one octet, the
  8-bit talkgroup of a group call;
* a second such bank for LSN 9-16;
* an options octet: bit 7 set means the private-call banks follow, the rest's meaning is
  unknown;
* optionally two banks of private calls, where each marked LSN then carries a 16-bit radio.

The engine keeps one assembler, not one per timeslot, so an interleaved multi-block status
on both timeslots drops the partial status rather than joining the two. A one-block status
(the common case) is unaffected.

## 4. Calls

A call starts on the rest channel. The Voice LC Header on it carries the grant, whose Full
LC names the rest channel that the radios *not* in the call move to, and the call keeps the
rest channel's LSN as its traffic channel.

| Grant | FLCO | FID | Fields (7 bytes of LC payload) |
|---|---|---|---|
| Group voice | `0x04` | `0x10` | byte 0 service options, bytes 1-2 reserved, byte 3 8-bit group address, byte 4 bits 4-0 rest LSN, bytes 5-6 source address |
| Private voice | `0x07` | `0x10` | byte 0 service options, bytes 1-3 24-bit target address, byte 4 bits 4-0 rest LSN, bytes 5-6 source address |

The group address is 8 bits on Capacity Plus, not the 24 bits of an ETSI group call. Late
entry uses the site status instead: a running group or private call on an LSN that names a
followed talkgroup (or this radio, for a private call) is followed from the activity
stream, which is what makes joining a call halfway through work.

A followed call ends after `CP_INACTIVE_MS` (5 s) with no burst on its slot, or
`CP_HANG_MS` (4 s) after a terminator with LC, or at `CP_CALL_MAX_MS` (5 min). The radio
then returns to the rest channel, or hunts when it does not know one. A call just left on
an LSN is not followed again for `CP_REGRANT_MS` (2 s).

## 5. The engine

`cp_ms.h` is the whole interface; it has no hardware dependency and its tests run on the
host with `make -p tests/host` and `tests/host/cpTest`.

| Call | Fed with |
|---|---|
| `cp_ms_start()` | the repeater pool, the talkgroups to follow, the radio's ID, options |
| `cp_ms_slc()` | every short LC the CACH carried, with its opcode |
| `cp_ms_csbk()` | every CSBK, with its slot and colour code |
| `cp_ms_grant()` | a Voice LC Header's Full LC (FLCO and FID) on the rest channel |
| `cp_ms_burst()` | each burst of the followed call, and its terminator |
| `cp_ms_lost()` | the receiver lost the signal |
| `cp_ms_poll()` | returns `CP_ACT_TUNE` with the repeater and slot to tune |

States are `CP_STATE_HUNT`, `CP_STATE_REST` and `CP_STATE_CALL`, as the Tier III engine's
(control becomes rest). Options: `CP_OPT_MONITOR` follows every talkgroup,
`CP_OPT_PRIVATE` follows private calls to `own_id`, `CP_OPT_LATE` joins running calls from
the site status, `CP_OPT_ANY_CC` ignores the programmed colour codes. A burst or CSBK on
another colour code is ignored, as on a conventional DMR channel.

## 6. The system record in the codeplug

A Capacity Plus or Linked Capacity Plus site is a system record of the generic layer, as a
Tier III one is (`dmr-trunking-codeplug.md`): key `CODEPLUG_KEY_SYSTEM + n - 1`, the same
header, and system type 5 (`CODEPLUG_SYSTYPE_DMR_CP`; Tier III stays 1, P25 keeps its
values). A build with `CONFIG_DMR_TRUNK` reads it through `core/dmr/trunk/cp_plug.c`
(`cp_plug_load()`), and host test `tests/host/cpPlugTest.c` covers it.

The header's transmit flag means what it means for Tier III: set, the radio would be a
subscriber of the site; clear, it follows the site and never transmits. Nothing in this
build transmits on a Capacity Plus site either way (9); the flag is kept so a record
written for a radio that can transmit is not silently changed.

The type's block, straight after the header:

| Offset | Size | Field |
|---|---|---|
| 0 | 1 | Block version: 1 (one site, the whole pool) or 2 (an explicit site list follows). Any other value: the system is not usable |
| 1 | 1 | Options: 0x01 follow every talkgroup, 0x02 follow private calls to the radio's ID, 0x04 late entry from a site status, 0x08 ignore the programmed colour codes. Other bits are reserved (written 0, kept) |
| 2 | 1 | Repeaters in the pool, 0-8 (`CP_REP_MAX`) |
| 3 | 1 | Talkgroups to follow, 0-16 (`CP_TG_MAX`) |
| 4 | 9 each | A repeater: MS receive Hz (4), MS transmit Hz (4), colour code (1, 0xFF = any) |
| after the repeaters | 2 each | A talkgroup: its 8-bit group address (1), flags (1): bit 0 follow it when no channel asks for it, the rest reserved |
| after the talkgroups (version 2) | 1 | Site count `nsites`, 0..`CP_SITES_MAX` (8) |
| then (version 2) | 3 each | A site: site number 1..`CP_SITE_NO_MAX` (15), first pool repeater (1..repeaters), repeaters in the site (1..8, `first + count - 1 <= repeaters`) |

Repeater k in the record is the engine's `cp_rep_t[k - 1]`. A pool whose receive frequency
is 0 is not a repeater and ends the pool at that entry. The transmit frequency is the
repeater's other half of the pair; a record that does not know it writes 0, because a
receive-only follower never tunes to it. The colour code is per repeater, as a Tier III
control channel's is per channel; 0xFF, the default a RadioReference page gives, accepts
every colour code on that repeater.

Version 1 has no site list: the whole pool is one site on the air. Version 2 adds the
explicit Linked Capacity Plus site list (7): each entry names one 4-bit site number and a
contiguous slice of the same 8-repeater pool, so the record still holds at most 8 repeaters
and 16 talkgroups. The writer writes version 1 when there are no sites and version 2 when
there are sites. The parser refuses the record whole when the list is cut short, `nsites`
> 8, a site number is 0 or above 15, `first` or count is 0, the slice runs past the pool,
a site number repeats, or two sites claim the same repeater. Version 1 records are read as
before, with `nsites = 0`.

**Talkgroups are 8 bits wide on this air interface.** The grant names the group address in
one octet (`CP_FLCO_GROUP_GRANT`, `lc[3]`), so a codeplug talkgroup whose address is above
255 cannot be followed at all: it is not truncated to its low octet, because truncating it
would follow a different group. The Codeplug Editor reports it as a problem instead. The
radio's own ID and a private call's 24-bit target are not affected.

## 7. Linked Capacity Plus site list and roaming

The explicit site list is the record's version 2 tail (6): entries
`s_i = (num_i, first_i, count_i)`, `0 <= i < nsites <= 8`. The entries are validated as
disjoint slices of the one pool: `1 <= num_i <= 15`, `1 <= first_i`, `1 <= count_i`,
`first_i + count_i - 1 <= nrep`, site numbers unique, and no repeater in two sites. The
site numbers are the 4-bit numbers the air carries; they are not frequencies.

A neighbour report (CSBKO `0x3B`) carries the reporting site's number (`nb_site`) and up to
`CP_NEIGHBORS` (6) bytes, each byte a neighbour site number in the high nibble and that
neighbour's rest LSN in the low nibble. The engine stores the latest report (`nb`,
`nb_count`). It moves to a listed neighbour when the active rest channel is weak (RSSI
below `leave_dbm`) or has no PDU for `CP_NOSIG_MS`, when `cp_ms_lost()` is called, or when a
call ends with no known rest channel. `roam_try()` scans the report's bytes in report
order and takes the first neighbour such that:

* the neighbour site number is not 0 and not the active site's number;
* the neighbour site is in the explicit list (otherwise `offlist` increments and the next
  byte is tried);
* the low-nibble rest LSN is 0 (use local repeater 1) or maps to a local repeater
  `1..count_i` (otherwise `unmapped` increments and the next byte is tried).

The radio then tunes pool repeater `first_i + local - 1` (both timeslots, reason
`CP_WHY_ROAM`), sets the site active, enters `CP_STATE_HUNT`, clears the report so a stale
report cannot move it twice, and increments `roams`. A report whose `nb_site` is not the
active site is ignored. With no explicit list (`nsites < 2`) or no acceptable neighbour,
the normal hunt on the active site continues. A listed site's rest announcement or site
status makes that site active when it names the site's own number.

**Proof (site bounds and mapping).** Let the pool be `R = {1..n}`, `n <= 8`. For a valid
record every site satisfies
`R_i = {first_i, ..., first_i + count_i - 1} subseteq R` and the sets `R_i` are pairwise
disjoint by the parser's `used[]` check. The site-local mapping of an LSN `L` is
`f_i(L) = first_i + ceil(L/2) - 1` when `1 <= L <= 2*count_i`, and unmapped otherwise; then
`f_i(L) in R_i subseteq R` and the slot is `1` for odd `L`, `2` for even `L`, unchanged from
`cp_lsn_chan`. The hunt's candidate range is `[first_i, first_i + count_i - 1]` (`site_first`
and `site_last`), so every hunt retune is in `R_i`. For a neighbour byte
`b = 16*num + lsn`, the candidate target is
`first_i + (lsn ? ceil(lsn/2) : 1) - 1`, which is in `R_i` by the `local <= count_i` test;
otherwise it is skipped. The loop runs at most `CP_NEIGHBORS = 6` times, each candidate at
most once, and the report is cleared on success, so one report gives at most one roam and
`roams` changes by at most 1 per report. Every site number and LSN is bounded by the 4-bit
fields (`0..15`); `nsites <= 8`. Tests: `cpTest.c` (site-local mapping, offlist, unmapped,
weak-rest and lost-signal roaming, hunt wrap inside the site, no list -> no roaming) and
`cpPlugTest.c` (versions, site list parse/refusals, cfg copy).

## 8. The radio core

`radio_sm.c` runs the engine the way it runs the Tier III one, from the channel that is
selected:

| Event | What the core does |
|---|---|
| A channel of a Capacity Plus system is selected | `cp_plug_load()` reads the record, `cp_ms_start()` gets the pool, the record's talkgroups and options, the channel's group address and the radio's DMR ID; `cp_plug_cfg()` copies the record's site list to the engine's `cp_cfg_t` (section 7) and `cp_ms_start()` starts on the first site's slice (or the whole pool when there is no list) |
| A short LC arrives | `cp_ms_slc()` with its opcode |
| A CSBK arrives | `cp_ms_csbk()` with the slot and colour code the burst carried |
| A Voice LC Header arrives on the rest channel | `cp_ms_grant()` with its FLCO and Full LC |
| A burst of the followed call arrives | `cp_ms_burst()`; on the followed slot and colour code the burst goes on to `dmr_call.c` with `cp_lc` set, so the Voice LC Header / embedded LC (FLCO 4 or 7, FID 0x10) starts and plays as a group / private call; any other burst is consumed |
| The receiver loses the signal | `cp_ms_lost()` |
| Every pass of the DMR work (10-30 ms) | `cp_ms_poll()`; `CP_ACT_TUNE` retunes the receiver to that repeater's receive frequency and listens to that timeslot, which is how the radio moves with the rest channel and into a call |
| Another channel or zone is selected, or the channel stops | `cp_ms_stop()` |

The channel's group address is the talkgroup the radio answers; the record's talkgroups are
the rest it follows, which is the RX group list of a Tier III channel by another name. The
monitor option follows every talkgroup on the site, as digital monitor does on a
conventional channel.

The colour-code filter is the engine's: a burst or CSBK on a colour code the repeater's
entry does not name is ignored, as on a conventional DMR channel. A Capacity Plus channel
is receive only: the radio does not register or affiliate, so the site does not know it is
there (9).

**Kind 5 dispatch contract.** The editor writes Capacity Plus channels as kind 5
(`CODEPLUG_KIND_DMR_CP`) and systems as type 5 (`CODEPLUG_SYSTYPE_DMR_CP`); PR #32's editor
and import already did, and the radio core's dispatch now matches it:

* `codeplug_kind_trunked()` and `codeplug_kind_group()` include kind 5: it is never a scan
  stop or a dual-watch side, and it counts to the 64 talk groups per zone.
* `parked()` lets kind 5 run on its record's DMR mode (a `C+` channel is not parked).
* `t3_channel()` starts the follower for kind 5 (and still for a kind 1 channel whose system
  record is type 5); a kind 5 channel whose record does not load is unavailable, receive
  only, and retried when the codeplug changes (`t3_kv_retry`).
* `ui_svc_t3_channel()` reports a kind 5 channel's system with `radio_cp_usable()`, and
  `radio_t3_name()` returns type 5 system names; `ui_menus.c` shows the system name and talk
  target instead of the bare `C+` tag.
* **Scan rules.** Kind 5 is in `codeplug_kind_trunked()`, so `scan_listens()` rejects it:
  a CP channel is never a scan stop or a dual-watch side, whatever its Scan Add flag says.
  A zone scan started on a CP channel stops the follower as it tunes the first conventional
  stop and visits only conventional channels; cancel returns to the origin CP channel and
  restarts the follower. A CP-only zone scan has no stop, so it ends with the follower as
  it was. **One-engine invariant:** `cp_channel()` calls `t3_off()` before starting CP,
  `t3_channel()` calls `cp_off()` before any non-CP channel, and `t3_start()` calls
  `cp_off()`; therefore `cp_on` and `t3_on` are never true together after a dispatch.
  Tests: `test_cp_scan_one_engine()` in `tests/host/radioCoreTest.c`.
* `dmr_configure()` with `cp_on`: `own_id` from the record, `rmo`, both slots, `cp_lc`,
  `hear_all`, any colour code only when an option or entry says so (or the entry is
  `CP_CC_ANY`), zero reply windows, and `ts` fixed at 1 so a rest/call move is not a channel
  change that could end the call.
* `cp_tap()` feeds every burst to `cp_ms` and returns true (consume) unless the burst is
  voice / Voice LC Header / Terminator LC, `cpm.state == CP_STATE_CALL`, its slot is
  `cpm.call.slot`, and its colour code matches the tuned repeater (or any colour code).
  `dmr_call.c` treats FLCO 4/7 with FID 0x10 as voice only when `cfg.cp_lc` is set, reading
  the group address from LC octet 5, a private 24-bit address from octets 3-5 and the source
  from octets 7-8.

**Proof (dispatch and audio isolation).** Let `T` be a burst received while `cp_on`.
1. `T` is always applied to `cp_ms` first, in the same order as before, so the engine's state
   machine and counters are unchanged.
2. `cp_tap` returns false only for `T.kind in {VOICE, VOICE_LC_HEADER, TERMINATOR_LC}` and
   `cpm.state == CP_STATE_CALL` and `slot == cpm.call.slot` and `cc_ok(T.cc)`. Therefore every
   hunt/rest CSBK, every other talkgroup's grant and every other LSN is consumed; no
   conventional call can start from them (`rx_lc` is not reached).
3. For a returned burst `rx_lc` accepts only `dmr_lc_is_voice(lc)` or, with `cp_lc`, FLCO
   4/7 + FID 0x10; `cfg.cp_lc` is set only while `cp_on`. The call's raw LC bytes stay in
   `call_lc`, so the terminator's `memcmp` and `rmo` check match. Bounds: group address is
   8 bits (`lc[5] <= 255`), source 16 bits (`<= 65535`); out-of-range counts cannot occur.
4. On any followed call `cfg.ts` stays 1 while `listen.both_ts == true`, so `rf_change` in
   `dmr_call_configure()` does not fire on a rest/call slot move (`cp_slot` changes only
   `view.ch.timeslot`); the call is not ended by the move. PTT is refused in `t3_ptt_down()`
   whenever `cp_on`, before any DMR keying path, and `t3_ptt_down` is called before
   `dmr_ptt_down`.

**Interaction tests.** `tests/host/radioCoreTest.c` `test_t3_cp()`: registry and dual-watch
refusal; usable and name; kind 5 selection starts the follower; non-listed talkgroup grant
leaves `rx_calls`/`rx_voice_bursts` unchanged; listed TG 201 grant on TS2 starts the call and
plays slot-2 voice, while slot-1 and CC-3 voice do not increment `rx_voice_bursts`; PTT leaves
`sim.air_count` unchanged; terminator plus 4 s hang returns to rest TS1; missing record is
unavailable, receive only, and starts after the record is written. `cpPlugTest.c` checks kind
5 is built, trunked and a group channel.

## 9. What is not here yet

* **Transmitting.** This is a follower, as the Tier III engine is for a radio without
  `CONFIG_DMR_TRUNK_TX`: no registration, no call requests, no access rules. A Capacity
  Plus site is never transmitted on, whatever the system record's transmit flag says.
* **Data revert windows** (CSBKO `0x29`, `0x2A`): parsed in the reference notes, not acted
  on. A data call's window is ignored.
* **Hytera XPT** is a different one again: the same CSBKO range is not enough to follow it,
  and nothing here reads it.
* **Connect Plus** is a different protocol (its own control channel and CSBKO values, FID
  `0x06`). It has its own receive-only beta engine, record and import (dmr-connect-plus.md);
  nothing here follows it. The Codeplug Editor keeps the two protocols apart rather than
  importing a Connect Plus page as a Capacity Plus one.

## Sources

* MOTOTRBO System Planner: the rest channel, call start and rest channel move (Capacity
  Plus Single Site, Multi Site).
* RadioReference's Capacity Plus threads: CSBKO 62 (`0x3E`) channel status and the
  neighbour report.
* The `dmrgo` reference implementation (USA-RedDragon), whose Capacity Plus follower and
  PDU definitions agree with the layouts above.
