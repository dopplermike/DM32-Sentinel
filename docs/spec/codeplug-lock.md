<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
# Codeplug password

W2WFP. With a password set, the PC side can't read or write the codeplug, read the radio's memory or start a firmware
update until the password is given. The codeplug is stored scrambled while a password is set. The same record and rules
in the P and E lines, so a radio locked on one stays locked on the other. `CONFIG_CP_LOCK`
([build-config.md](../build-config.md)); a board needs a lock area in its flash map (`hal_flash_map_t.lock_*`). Which
radios have it: [feature-matrix.md](../feature-matrix.md).

Code: `core/codeplug/cp_lock.c`, the scrambling in `core/storage/storage.c`, the debug link in
`core/debuglink/debuglink_cplock.c`. Tests: `tests/host/cpLockTest.c`, `tests/host/cpsTest.c` (`cpsTestLock`).

## 1. What it guards against

| Way in | With the password set and not given |
|---|---|
| The CPS on the cable (open-firmware protocol, fast protocol) | Only the radio info answers. Reads and writes are refused, apart from what the guard leaves (below) |
| The debug link, on the cable or over the air | Only PING, VERSION, INFO_CHIP, LINK_HOLD, SUPPORT, CPLOCK, a normal REBOOT, HWOPT's list, STORAGE's INFO and the fast protocol's INFO, STATUS and ABORT. Everything else answers status 8 (`DL_ST_LOCKED`). A list of what is allowed, so a command added later stays closed until it is named |
| The stub entry (firmware updates from the CPS) | Refused, on the debug link and on the stub's own listener |
| TFTP (the codeplug and ID database files) | Neither reads nor writes, apart from what the guard leaves (below) |
| HTTP (views, screen, controls, WebSocket), rigctld, SNMP | 403, a rejected command, no answer |
| The radio's own menus | Open, as is over-the-air zone sharing. A factory reset with a password set is the wipe (6) |

What the password guards (record flags, 2): reading the codeplug, writing it, or both (the default, and what a record
from 2.3.0 means). The guard only opens the codeplug's own side: with writing alone guarded, the fast protocol's SUMS
and READ and a TFTP get answer without the password; with reading alone guarded, a fast-protocol write session of whole
blocks (LZ4 or blank, never a patch, which is checked against the stored block and so tells its contents; no SUMS
either) and a TFTP put. The open-firmware protocol, the radio's memory, the settings region, the stub, firmware updates,
HTTP, rigctld and SNMP need the password in every mode, and the codeplug is scrambled in every mode. A 2.3.0 build
reads a newer record as guarding both.

Not guarded:

- **The bootloader.** Holding PTT and SK1 at power-on starts the vendor bootloader, which loads any firmware. Kept as the
  recovery path.
- **A dump of the flash chip, or another firmware reading it.** The codeplug is scrambled (4), not encrypted. The key
  comes from the SoC's unique ID (which INFO_CHIP gives even while locked, and any firmware the bootloader loads can
  read) and the record's seed (on the flash chip), and the method is in this public source. It stops stock
  or other firmware and a casual look at a dump, not someone who studies RadioWorks.

## 2. The record

The lock area: three erase units above `openfw_end`, where no CPS, TFTP or ID database write reaches.

| Unit | Holds |
|---|---|
| 0, 1 | The record, twice. The newest valid copy counts; a write goes over the older one, so a power cut leaves the other |
| 2 | The conversion's log (5) from its start, the misses (3) in its last 512 bytes |

Record, little endian, 84 bytes:

| Offset | Size | Field |
|---|---|---|
| 0 | 4 | Magic `RWLK` (0x4B4C5752) |
| 4 | 1 | Version, 1 |
| 5 | 1 | Flags: bit 0 a password is set; bit 1 the codeplug reads without it; bit 2 it is written without it (both clear: both guarded, as 2.3.0 wrote them) |
| 6 | 1 | Scrambling: 0 off, 1 on, 2 converting on, 3 converting off |
| 8 | 4 | Sequence |
| 12 | 4 | A conversion's next address |
| 16 | 16 | The scrambling's seed: kept when the password changes |
| 32 | 16 | Salt |
| 48 | 32 | Verifier: SHA-256 over the salt and the password, chained 4096 times (`cp_lock_hash`) |
| 80 | 4 | CRC-32 of bytes 0..79 |

The password: 4 to 32 octets. Never stored, never sent off the radio. After 5 wrong tries in a row the next waits 30 s,
doubled for each further miss up to 10 minutes. The count survives a restart: each try writes a byte to the last 512
bytes of unit 2 before its answer goes out (0x00 a miss, 0x5A the right password, which forgives the misses before it).
At power-on the radio counts the misses after the last 0x5A and starts the wait over. When those bytes are full, or the
log is erased, they are erased and the count so far written again (up to 12). Changing or removing the password, and
the wipe, write both copies of the record, so no older copy keeps an old verifier or seed.

## 3. Unlocking

Given for one programming session (`DL_CMD_CPLOCK` UNLOCK, [debuglink.md](debuglink.md) 3.35). Set, change and remove
need it given, or none set; whoever set it goes on in the same session. The session ends, and the radio is locked again,
on any of:

| Event | Why |
|---|---|
| 4 s (`CP_LOCK_SESSION_MS`) with no byte from the host | the CPS closed or the cable came out; a UART can't report either |
| the host port opening or closing (`hal_stream_t.connected`) | a USB port reports it at once |
| a wrong password | someone else trying the radio in another's session |

A command the radio is still running (a sector erase) renews the session when it finishes, so its time doesn't count as
silence. A session that ran out isn't renewed by the next host's bytes. A new password keeps the
scrambling as it is; the first one starts the conversion, and removing it starts the conversion back.

## 4. Scrambling

The codeplug range: the 64 KB "EEPROM" image and the "flash" image up to `openfw_end` (the ID database included), less
any other area of the map that sits inside them. Each byte other than 0xFF is shifted by an offset 0..254 (mod 255),
keyed by the address and a 64-bit key; 0xFF stays 0xFF both ways. So an erased byte still reads erased, every
erased-flash check works unchanged, and a write programs only erased bytes, as before.

| Item | Rule |
|---|---|
| Key | The first 8 octets of SHA-256 over "RWSCR1", the flash chip's 96-bit ID and the record's seed |
| Offset | splitmix64 of the key XOR (address / 8) × 0x9E3779B97F4A7C15, byte (address mod 8), mod 255 |
| Where | `storage_cp_read`, `storage_cp_program`, `storage_sector_write` and `storage_write` take and give plain bytes. Every reader and writer of the range uses them, so the CPS, TFTP and the radio's own reads see plain bytes |
| Journal | A rewrite's copy in the sector journal is the scrambled sector: no plain copy of the codeplug is left there |

## 5. Converting

Setting the first password, or removing the last, converts the range a sector at a time on the housekeeping task, up
to 50 ms each 100 ms. The radio works meanwhile: below the record's next address the range is in its new form, from it
in its old form, and every read and write follows that. The PC can't write while it runs (CPS writes refused, TFTP
"being converted", the fast protocol's BEGIN busy); set and remove answer busy.

| Step | What is written |
|---|---|
| A blank sector | A "done" log entry only |
| Any other | A "begin" log entry with the sector's CRC before and after, the sector through the journal, a "done" entry |
| Log full | The record with the next address, then the log erased |
| The end | The record with scrambling on or off, then the log erased (the misses written again) |

At power-on the record's next address moves on by the log entries carrying its sequence. A sector begun and not done is
done when its CRC is the one after, to do again when it is the one before (the journal has finished it by then).

## 6. The wipe

For a lost password, and on purpose from the Security tab: `DL_CMD_CPLOCK` WIPE, locked or not. Every sector of the
codeplug range that isn't blank is erased first, then the settings ring and the sector journal (so no older settings
record or journal copy is left), then both copies of the record (no password, scrambling off), then the settings reset
and a restart. A power cut part way leaves the password guarding what is left. A factory reset from the radio's menu
with a password set is this wipe.

## 7. The CPS

The editor's Security tab sets, changes and removes the password on the connected radio, with what it guards (reading
and writing, reading only, writing only), shows whether one is set, what it guards and how far a conversion is, and
offers the wipe (a confirmation first). Connecting to a locked radio asks for the password, with "Forgot the password?
Wipe the radio"; when only writing is guarded, also "Read the codeplug without the password". When only reading is
guarded it still asks: the editor's writer plans and checks a write with SUMS, which that mode refuses (not yet a
whole-block writer). The update page asks for it too, and warns that firmware older than 2.3
can't read a scrambled codeplug: remove the password first, or write the codeplug again after the installation.

While connected the editor sends a STATUS each second the line has been quiet for 0.9 s, to hold the session (3). It
never goes between a request and its answer: other writes wait for it, and a buffer clear waits until its answer is
taken. A STATUS that says locked asks for the password again.

## 8. The E line

E kept its verifier in the key store before 2.3. At its first start on 2.3 it moves one found there into this record
(`cp_lock_adopt`), which starts the scrambling, and clears it from the key store.
