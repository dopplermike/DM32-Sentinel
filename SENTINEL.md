<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->
<!-- Copyright (c) 2026 The DM32 Sentinel Contributors -->

# DM32 Sentinel — development foundation

An independent, experimental public-safety and situational-awareness firmware project for the Baofeng DM-32UV, based on RadioWorks and RadioFoundry. Not an official release of either project. Retain LICENSE, AUTHORS, CONTRIBUTORS, NOTICE.md and existing file notices.

## Baseline

- Upstream: [RadioWorks P2.5.0](https://github.com/w2wfp/radioworks/releases/tag/P2.5.0)
- Source commit: `38b35ad19019564310f154aac1f9f90428c693af`
- Board: `dm32`; platform: `hrc7000`; C-SKY CK803S
- Compiler pin: GCC 14.2.0, as defined in [platform.toml](platform/hrc7000/platform.toml).
- Branch policy: keep `main` aligned with upstream; use `sentinel-dev` for integration and short-lived feature branches for individual changes.
- Status: baseline host tests, target compilation, size and stack checks passed ([run](https://github.com/dopplermike/DM32-Sentinel/actions/runs/51264755293)). Device validation still pending.

## First build (no hardware)

On Linux with Docker, Git, Python 3 and make:

```sh
git clone --branch sentinel-dev --recurse-submodules https://github.com/dopplermike/DM32-Sentinel.git
cd DM32-Sentinel
make -C tests/host -j"$(nproc)"
tools/docker/csky-toolchain/run.sh sh -c 'make BOARD=dm32 && make BOARD=dm32 size && make BOARD=dm32 stack-check'
sha256sum build/dm32/rfoundry_dm32.bin
```

See [build documentation](docs/dev/building.md) and [board bring-up](docs/testing/dm32-bringup.md). The unmodified application binary is a development artifact, not a ready-to-install CPS package. Codec, stock images and backups must remain local. Record commit, compiler version, section sizes, stack-check result and SHA-256. Do not publish test releases or connect to a radio as part of CI.

## Baseline measured resources

The first build used 783,568 bytes of the 880 KiB application region and 182,152 bytes of the 211,456-byte main RAM region. The static stack check passed with 48 bytes of additional UI margin and zero additional startup margin after its configured allowance. Preserve these budgets. The target includes P25 Phase II, GPS, paging and MDC; actual radio interoperability remains unverified.

## Initial feature sequence

| Milestone | Scope | Exit criterion |
|---|---|---|
| 0.0.1 | Baseline build | Host tests, zero-warning target build, size and stack checks, checksum; hardware verification separately |
| 0.1 | Public-safety reception | Validate existing fire paging, MDC-1200, codeplug imports, scanning and receive capability against fixtures and authorized bench tests |
| 0.2 | GPS and map | Position service integration; simplified local vector map, north-up, zoom and waypoint markers; offline map pack generator; bounds and malformed pack tests |
| 0.3 | Environmental sensing | Receive-only 433.92 MHz pulse capture feasibility, known weather-sensor fixtures, original protocol implementations from documented specifications, sensor list and timestamps |
| 0.4 | Digital reception | Audit existing P25 conventional/trunked and Phase II support; test authorized reception in a controlled bench setup |

No claim of actual hardware coverage, decode interoperability or operational fitness is made by a source build. This is not a replacement for agency-approved communications equipment.

## Engineering constraints

- Follow [AGENTS.md](AGENTS.md), [clean-room rules](docs/CLEANROOM.md) and [forking guidance](FORKING.md). No external aftermarket firmware or copyleft decoder code may be copied into this MIT lineage; implement from clean public specifications and permissively licensed sources only.
- New features must have opt-in configuration, host tests, appropriate UI flows and measured flash/RAM/stack budgets. Reuse the position service and HAL.
- Map pack storage needs a documented non-overlapping allocation before any flash write is implemented. Start with a synthetic geometry fixture and simulated GPS fixes.
- Environmental sensor reception is unproven: validate pulse capture timing and filters before attempting decoder implementation. Do not enable transmission in sensor mode.
- Keep existing codeplug lock, RF protections and public-source boundary checks intact. Do not commit keys, stock firmware, calibration, sensitive codeplugs or device dumps.
- No firmware is flashed or transmitted by an automated build. Back up and validate recovery before the owner conducts any physical test.

## Offline map development

See [map pack format and host tooling](docs/sentinel-map-pack.md). The encoder and streaming C reader/renderer have passed 11 host tests, including simulated GPS, clipping and corruption rejection. The map engine is not linked into the application. CI checks the standalone target objects separately, and live UI, GPS integration, map storage and hardware verification remain pending. The prior encoder-only build passed ([run](https://github.com/dopplermike/DM32-Sentinel/actions/runs/51343699304)).

## Alpha 0.1 bench build

The opt-in alpha uses the existing text startup screen and About name with Sentinel branding, plus `CONFIG_MDC_MONITOR=y` for automatic MDC reception on programmed receive-only FM memories. Ordinary builds retain upstream branding and the new option defaults off. CI checks the control and alpha builds, map tests, existing host tests, feature configuration, size and stack. See the [owner bench test checklist](docs/sentinel-alpha-test.md). GPS map display, 433 MHz sensors and new digital voice functionality are not in this alpha. Hardware results remain pending.
