<!-- SPDX-License-Identifier: MIT -->

# DM-36 bring-up and read-only discovery

This page is the safe first-contact plan for the DM-36 in RadioWorks 2.5.0, based on the RadioWorks 2.4.1 tree.
The hardware reference is [hardware-dm36.md](../spec/hardware-dm36.md), the board entry is
[board.toml](../../boards/dm36/board.toml), and the hardware-fact worksheet is
[dm36-hardware-facts.md](dm36-hardware-facts.md).

## 1. What 2.4.1 already contains

The 2.4.1 tree already has a DM-36 board in bring-up. It has a real flash map, a stub profile, protected data
flash ranges and board tests. This scaffold does not replace them and does not add new write support.

Treat the existing port as unverified for the owner's handset until the read-only steps below pass. The hardware page
records facts from the owner's handset: stock version `DM36.NRFB.01.020`, bootloader `BFUV36-V1`, boot ROM over
UART0 at 115200 baud, 16 MiB data flash with JEDEC ID `852018`, and calibration in the page pool tagged 2. Those
facts still need to match the owner's radio.

The battery's USB-C socket provides charging power only. Do not use the factory firmware updater. Keep the program
flash and data flash backups private because they can contain the owner's codeplug and DMR ID.

## 2. How CPS model detection works today

The current CPS is already multi-model. It does not have a separate hardcoded model list for DM-32UV or DM-36.

- `boards/<id>/board.toml` and the board sources are the model registry.
- `tools/boards.py` builds the model data. For each board, `codeplug.names` comes from the board name that the
  firmware reports on the debug link, its aliases and its board id.
- `data/radios.json` (built by `desktop/buildlib/build.py` from `boards/*/board.toml`) carries each model's codeplug base, codeplug end and codeplug names.
- The Codeplug Editor calls `identify(radios)` over the programming port. It matches the board name from the
  radio's probe reply against `codeplug.names`. It then uses that model's codeplug base and end.
- For DM-36, the registry contains `Baofeng DM-36` and `dm36` as debug-link names. Its flash map gives codeplug
  room from `0x700000` to `0xE00000`.

This is the RadioFoundry multi-radio path the CPS uses: one CPS, many models, and model detection from the
board name instead of a fixed model screen. What is still model-specific is the data behind the registry. A new
radio still needs a board entry, a real flash map, a firmware board name and its codeplug conversion support.
The CPS does not infer a memory map from unknown bytes.

## 3. Read-only discovery order

Run one step at a time with the owner. Stop at the first mismatch and report it. Do not write either flash to fix a
mismatch.

### Step A: Identity and cable

Use items 1 to 4 of the [worksheet](dm36-hardware-facts.md). Confirm the label, the board marking, the
programming jack and the host serial port. Record any USB IDs that the host shows for the cable. Do not expect a
radio USB data device on the battery socket.

### Step B: Read-only debug link

If the radio already runs a RadioFoundry build, use the debug link only:

```
python3 tools/rfoundry_debug.py --port PORT ping
python3 tools/rfoundry_debug.py --port PORT version
python3 tools/rfoundry_debug.py --port PORT diag
```

Here `PORT` is the host serial device. Expect the board name `Baofeng DM-36` and features that include
`HOSTLINK` and `DEBUGLINK`, with no `USB` or `GPS`. Record the exact version, display line, feature list, flash
ID, calibration line and battery line.

If the radio still has stock firmware, do not install anything to make this step work. Skip to Step C.

### Step C: Boot ROM probe and read-only backups

This uses the existing HR_C7000 stub path. It reads the radio; it does not write either flash. Connect the
programming cable and keep the radio off. Do not hold `PTT + SK1`: on the owner's handset this opened the factory
reset screen, not the boot ROM. Start the tool first. When it says it is waiting for the radio, switch the radio
on normally with no keys held.

Probe first:

```
python3 stub/stubtool.py PORT --board dm36 --probe
```

Result on the owner's handset (2026-12-20): passed. Boot ROM answered with the tool waiting and no keys held. `q128`
JEDEC `852018` matched the 16 MiB data flash; `progmem` JEDEC `c84014` matched the 1 MiB program flash; no
warnings. The unused `nand` line read `2018`. The screen stayed black with a slow yellow LED blink in loader
mode. No backup or install was started.

Stop if the tool prints a write action or asks for a write option. Do not use the stock updater.

Then read both flashes into a private folder outside the repository:

```
mkdir -p private/dm36-backup
python3 stub/stubtool.py PORT --board dm36 --progmem private/dm36-backup/program.bin --q128 private/dm36-backup/data.bin
```

Record both file sizes and a SHA-256 of each file. Stop if the read reports an error or a short file. Do not
commit these files to GitHub.

### Step D: Host-side checks against the backup

Use the backups only. Do not edit the radio. Check them with `tools/check_backup.py --board dm36 --probe PROBE.txt`
with the two backup files; give `--jedec 852018` if there is no saved probe text. The checker reads local files only
and does not open a serial port.

- Program flash is 1 MiB. The application base is `0x0300C000`; the first 48 KiB holds the stock bootloader.
- Data flash is 16 MiB. The observed JEDEC ID should be `852018` on this board.
- Check the stock version text and keep the matching program backup for the codec step later.
- Check the factory calibration page tagged 2 in the page pool below `0xC9000`. The earlier handset had it at
  `0x78000`; it can be elsewhere.
- Check that the open-firmware region `0x700000` to `0xE00000` is suitable for the port and that the protected
  ranges in `boards/dm36/board.toml` still match the radio data.
- Remember that `0xF00000` is the native codeplug area and the next 1 MiB before it is reserved.

Record what differs. Do not change the board entry from a guess.

### Step E: Stop gate

Stop after Step D and report the worksheet and backup results. Do not install a firmware image yet.

After the results are reviewed, the next step is a supervised first install with the owner present, verified
backups of both flashes and a recovery plan. That step is outside this read-only scaffold.

## 4. Later radio checks

After the stop gate and supervisor approval, use a dummy load and a second receiver or SDR bench. Follow
[hardware-dm36.md](../spec/hardware-dm36.md) section 11 and the feature checklist from
`python3 tools/bringup.py list --radio dm36`. Check FM receive and transmit, DMR receive and transmit with the
owner's matching codec, power levels with a wattmeter, and the remaining display edge and RTC items. Do not use
air tests without the approved bench setup.
