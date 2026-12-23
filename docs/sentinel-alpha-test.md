<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<!-- Copyright (c) 2026 The DM32 Sentinel Contributors -->

# DM32 Sentinel Alpha 0.1 — owner bench test

Experimental firmware, not agency-approved communications equipment. This is a development application for the DM-32UV. The alpha has a Sentinel-branded default splash and experimental auto-MDC on programmed receive-only FM memories. The existing RadioWorks features remain; the offline road-map engine is not yet in the application. No 433 MHz sensor decoding, new P25 encryption support, or RadioReference integration is implemented.

## Build and recovery prerequisites

- Download the successful `sentinel-alpha-0.1-validation` Actions artifact for the exact commit being tested, and its matching source archive. Verify the SHA-256 of the binary against SHA256SUMS.txt. FEATURES.txt records enabled features.
- Keep a private, independently verified backup of the current codeplug, factory calibration, program flash and data flash; do not publish these. Confirm that the original manufacturer firmware and recovery tools match the radio hardware revision. Do not assume 049 on a newer hardware revision.
- Use a known-good Windows 11 serial driver and cable. A cable that crashes the PC during reads is not safe for a flash. Close serial applications; use a charged battery and stable power.
- Read [DM32 bring-up and recovery](testing/dm32-bringup.md) and [hardware update mode](spec/hardware-dm32.md#132-baofeng-bootloader-update-mode). The downloaded binary does not contain the manufacturer's codec. Merge the correct stock codec locally, validate the image with the serial loader's dry run, and only then write it. The CLI is not a guarantee of recovery.
- Use the matching codeplug editor and start with a small receive-only test codeplug. Never copy a protected codeplug without its password. Do not attempt to transmit on public safety channels.

## Test sequence

Record firmware commit, radio hardware revision, stock firmware version, cable and Windows driver version; do not record keys, personal locations or sensitive radio IDs in public results.

| Test | Expected observation | Result |
|---|---|---|
| Boot and recovery | Default start screen identifies Sentinel; About identifies Alpha 0.1 and retains upstream attribution; correct display and buttons | Pending |
| FM receive | On a known authorized receive-only channel, squelch opens and normal voice audio plays | Pending |
| Two-tone page | Configure a pager with a known bench tone pair in CPS Paging, assign it to a receive-only FM memory; correct pair alerts, mismatched pair does not | Pending |
| Auto MDC | Program a receive-only FM memory with MDC mode Off, no pager, no own MDC ID. Listen to a known MDC-1200 bench source; valid received ANI shows on the caller line, normal voice remains intelligible | Pending |
| MDC control | On a transmit-capable memory with MDC mode Off and no pager, auto-monitor does not engage; do not key the radio | Pending |
| Scan | Scan a small receive-only zone with an FM paging channel and an MDC monitoring channel, compare dwell and audio against ordinary receive operation | Pending |
| GPS | Enable GPS in Settings > Location; outdoors, open Tools > Position. Verify real satellite count, fresh fix, position and signal page | Pending |
| 495 MHz receive | Attempt receive on a known appropriate bench signal with RX past bands enabled only if willing to accept the upstream experimental warning; compare to a known-good receiver. Never transmit out of band | Pending |
| P25 conventional | Check clear Phase I voice against a known authorized source; record audio quality and displayed metadata | Pending |
| P25 trunked | Check clear Phase I/II receive with a valid system configuration, recording actual lock/audio behavior rather than assuming built-in support means interoperability | Pending |
| Stability | Idle, scan and receive for 30 minutes with no resets, freezes or severe audio degradation; stop on unexpected behavior | Pending |

For paging and MDC settings see [Paging](spec/paging.md) and [MDC-1200](spec/mdc1200.md). For GPS and extended receive limitations see [DM32 radio reference](user/23-radios.md).

## Stop conditions

If the device reboots, fails to boot, loses audio, or behaves unexpectedly, stop and preserve the error details. Use the documented recovery route with the correct stock file if needed. Do not experiment with calibration, bootloader writes or undocumented flash addresses. Do not conduct operational dispatch or emergency communications with this alpha.
