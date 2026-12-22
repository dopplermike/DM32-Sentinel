<!-- SPDX-License-Identifier: MIT -->

# DM-36 hardware-fact worksheet for the owner's handset

This is a checklist for one DM-36 handset. Work through one item at a time. Tick the box, write the answer in
the Record field, then go to the next item. Stop at the first Stop condition and report it.

The companion plan is [dm36-bringup.md](dm36-bringup.md). The port's reference facts are in
[hardware-dm36.md](../spec/hardware-dm36.md). Those facts come from the 2.4.1 tree and the owner's handset. This
worksheet checks the owner's radio against them.

`PORT` means the serial port on the host for the programming cable. Use the actual device name for your system.
Keep all backups private. Do not commit them to GitHub.

## Phase 1: read-only facts

### 1. Label and board marking

- [ ] **Do:** Read the radio label. Remove the battery only if the maker's instructions allow it, then read the
  board marking inside.
- **Record:** Brand, model, FCC ID, serial number, manufacturer, and board marking.
- **Pass when:** The radio is a Baofeng DM36 and the board marking is recorded exactly.
- **Stop if:** The model or board marking is different from `DM36` or `DM36-C7000-V2.0`.

### 2. Battery, charger contacts and battery USB-C socket

- [ ] **Do:** Look at the battery, the charger contacts and the USB-C socket on the battery. Connect the cable to
  the battery socket and to the host. Check whether the host sees a data device.
- **Record:** Battery label, charger contact layout, and whether USB-C shows only charging or also a data device.
- **Pass when:** The radio charges through the battery socket and the host sees no radio data device there.
- **Stop if:** The battery socket creates a data device or the battery or contacts look damaged.

### 3. Programming jack and cable

- [ ] **Do:** Find the programming jack on the radio. Connect the programming cable to the host. List the new
  serial port. If the host shows a USB device for the cable, record its USB ID.
- **Record:** Jack location, cable type, `PORT`, and the cable's USB ID if shown. State that this is the cable,
  not the radio.
- **Pass when:** The host sees one serial port and the cable fits the programming jack.
- **Stop if:** There is no serial port, the cable does not fit, or the host reports a fault.

### 4. Normal power-on display

- [ ] **Do:** Power the radio on normally with the antenna off or fitted, and do not press PTT. Look at the
  screen and the boot text. Open the version or information menu if one exists.
- **Record:** Display size and color, boot text, firmware version, and any GPS menu or GPS line.
- **Pass when:** The screen shows a 240 x 320 color display and the radio reports no GPS feature.
- **Stop if:** The display is damaged, the radio does not power on, or the firmware asks to update.

### 5. Stock version and bootloader name

- [ ] **Do:** Read the stock firmware version from the radio menu or a read-only stock CPS screen. Do not press
  update. If a bootloader name is shown, record it.
- **Record:** Exact firmware version and exact bootloader name.
- **Pass when:** The version is recorded and the radio is not changed.
- **Stop if:** Any tool offers to update the firmware. Stop before the update starts.

### 6. Read-only debug link

- [ ] **Do this only if the radio already runs RadioFoundry.** Run:
  `python3 tools/rfoundry_debug.py --port PORT ping`,
  `python3 tools/rfoundry_debug.py --port PORT version`, and
  `python3 tools/rfoundry_debug.py --port PORT diag`.
  If the radio has stock firmware, write "stock firmware, skipped" and go to item 7.
- **Record:** Board name, firmware version, display line, feature list, flash ID, calibration line and battery
  raw line.
- **Pass when:** The board line reads `Baofeng DM-36`, the feature list includes `HOSTLINK` and `DEBUGLINK`, and
  it does not include `USB` or `GPS`.
- **Stop if:** The answer is garbage, the board name is different, or the tool asks to write anything.

### 7. Display edges and backlight

- [ ] **Do:** On the normal screen, look at all four edges, the corner cut-off and the backlight at low and high
  brightness. Do not change firmware.
- **Record:** Any clipped pixels, wrong colors, upside-down text, uneven backlight or flicker.
- **Pass when:** The whole picture is visible and the backlight changes smoothly.
- **Stop if:** The screen stays dark or the radio restarts while you look at it.

### 8. Keys, side keys, knobs and speaker

- [ ] **Do:** Test each keypad key in the menu without changing radio settings. Test the two side keys. Turn the
  channel knob one detent and back. Turn the volume knob through its range. Do not press PTT yet.
- **Record:** Key names that do not match the label, side-key behavior, encoder direction, volume steps and any
  speaker noise.
- **Pass when:** Each key, side key and knob does what the label says and the speaker is clean at low volume.
- **Stop if:** A key is stuck, a knob has no action, or the speaker has a loud continuous noise.

### 9. Battery reading against a meter

- [ ] **Do this only after item 6 passes.** Measure the battery voltage with a meter. Compare it with the
  battery reading on the debug link or the radio display.
- **Record:** Meter voltage and radio reading. State the charge state.
- **Pass when:** The reading is close enough for the scale, or record the difference.
- **Stop if:** The battery is swelled, hot or below the safe discharge level.

### 10. Boot ROM read-only probe

- [x] **Do:** Connect the programming cable and keep the radio off. Keep `PTT` and `SK1` released. On the owner's
  handset, holding `PTT + SK1` at power-on opened the factory reset screen; do not confirm that screen. Start
  the probe on the host first: `python3 stub/stubtool.py PORT --board dm36 --probe`. When the tool says it is
  waiting for the radio, switch the radio on normally with no keys held.
- **Record:** The tool output: chip IDs, JEDEC ID and any warning.
- **Pass when:** The tool answers, reads the program flash and data flash IDs, and writes nothing.
- **Stop if:** The tool mentions a write option, a write action or a firmware update. Stop and disconnect.
- **Result on the owner's handset (2026-12-20):** Passed. Boot ROM answered with the tool waiting and no keys held.
  `q128` JEDEC `852018` (16 MiB data flash); `progmem` JEDEC `c84014` (1 MiB program flash); no warnings. The
  probe's unused `nand` line read `2018`. The screen stayed black with a slow yellow LED blink in loader mode.
  No backup or install was started.

### 11. Full read-only backups

- [ ] **Do:** Make a private folder outside the repository, then run:
  `python3 stub/stubtool.py PORT --board dm36 --progmem private/dm36-backup/program.bin --q128 private/dm36-backup/data.bin`.
  Record the file sizes and a SHA-256 of each file.
- **Pass when:** The program file is 1 MiB, the data file is 16 MiB, and both reads finish with no error.
- **Stop if:** The tool reports a short read, a CRC error or a write. Do not retry with a write option.

### 12. Backup contents and calibration page

- [ ] **Do this on the host, using only the backup files.** Check the stock version in the program backup and
  the data flash contents. Find the factory calibration page tagged 2 below `0xC9000`. Check that the
  open-firmware area `0x700000` to `0xE00000` and the protected ranges in `boards/dm36/board.toml` match the
  backup. Do not edit the backup or the radio.
- **Record:** Stock version, codec profile if known, JEDEC ID, calibration page address, populated data ranges
  and any mismatch with the board entry.
- **Pass when:** The backup matches the expected 1 MiB program flash, 16 MiB data flash, `852018` flash ID, and
  the protected ranges make sense for this radio.
- **Stop if:** Any address, size or protected range disagrees with the backup. Stop and report it before any
  write.

## Phase 2: stop and report

After item 12, stop. Send the completed answers and the backup hashes to the owner. Do not install a firmware
image yet. The next step needs supervisor approval and a recovery plan.

## Phase 3: later radio checks, after approval

Do these only after the stop gate and with the owner supervising. Use a dummy load and a second receiver or SDR
bench. Do not use an antenna for transmit.

### 13. FM receive and transmit

- [ ] Receive a known FM signal on VHF and UHF. Check audio, squelch and signal meter.
- [ ] Transmit on a dummy load at each power level. Check frequency, deviation, CTCSS and output power with a
  wattmeter. Record the five level readings.

### 14. DMR receive and transmit

- [ ] Build the image with the owner's matching codec from the program backup. Do not share the codec image.
- [ ] Receive a DMR call and check voice on the speaker.
- [ ] Transmit a DMR call into a dummy load. Check that a second radio or SDR bench decodes the call and record
  the power readings.

### 15. Receive-only bands and remaining items

- [ ] Check airband AM and broadcast FM receive if the fitted hardware supports them.
- [ ] Check the RTC backup and the display bezel safe area. Record any difference from the board entry.

## Notes

Use this space for photos, port names, cable details and anything unusual:

```
Date:
Handset label:
Board marking:
Cable and PORT:
Stock version:
Bootloader:
Backup hashes:
Other notes:
```
