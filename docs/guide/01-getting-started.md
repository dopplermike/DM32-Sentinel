<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (c) 2026 The RadioFoundry Authors -->

# 1. Getting Started

[Guide home](README.md) · Next: [How the software is laid out](02-codeplug-basics.md)

## What you need

- A **Baofeng DM-32UV** or **Baofeng DM-36**.
- Its **USB programming cable**. The radio has no USB port of its own, so the cable is the only way in.
- A **Windows computer** or a **Mac**. Linux works too with the browser version (Chrome or Edge).
- About **15 minutes** the first time.

## Step 1: Get the programming software (CPS)

Pick one:

| | How | Good for |
|---|---|---|
| **Windows program** | Download **W2WFP RadioWorks CPS** from [Releases](https://github.com/w2wfp/radioworks/releases/latest). **Setup** installs it with a desktop icon. **Portable** runs without installing | Most people |
| **Mac program** | From the same Releases page: the **arm64** `.dmg` (or `.zip`) for an Apple silicon Mac (M1 and later), the **x64** one for an Intel Mac. Open it and drag the program to Applications. Apple menu > About This Mac says which: Chip Apple M1 or later is arm64 | Macs |

Both do the same things. The programs are not signed with a paid certificate yet, so the computer warns you the
first time:

- **Windows:** click **More info**, then **Run anyway**.
- **Mac:** open the program once; macOS says it can't check it. Click **Done**, open **System Settings > Privacy &
  Security**, scroll down and click **Open Anyway** next to W2WFP RadioWorks CPS, then confirm. After that it opens
  normally. (On macOS 15 a right-click and **Open** no longer offers this.)
- **Mac, a `.zip` test build** (made off a Mac, so not signed): macOS calls it **damaged**. Unzip it, drag the program to
  Applications, then in **Terminal** run these two lines once and open it as above:

  ```
  xattr -cr "/Applications/W2WFP RadioWorks CPS.app"
  codesign --force --deep --sign - "/Applications/W2WFP RadioWorks CPS.app"
  ```

  The first clears the download mark, the second signs it for this Mac only (no Apple account needed).

## Step 2: Put RadioWorks on the radio

1. Plug the cable into the computer and the radio. Turn the radio on.
2. Open the CPS and choose **Install**. Pick your radio (**DM-32UV** or **DM-36**).
3. Follow the steps on the screen. The program:
   - **backs up your radio first**, including its original firmware and channels. Keep that backup file somewhere
     safe. It is how you go back to stock.
   - copies the **voice codec** out of your radio's original firmware. DMR, P25 and NXDN voice need it. RadioWorks
     never ships it; it comes from your own radio. If you skip the firmware backup, the installer asks for Baofeng's
     firmware file (`DM32.01.01.049.bin`) instead. Without either one, FM works but digital voice does not.
   - writes RadioWorks Firmware for the radio you picked. The firmware for both the DM-32UV and DM-36 comes inside the CPS, so there is nothing to build or download.
4. When it finishes, the radio restarts and shows the RadioWorks start screen.

> **If the install can't start:** turn the radio off. Hold **PTT** and **SK1** (the side key just under PTT) and turn
> it on. The green LED lights. This is update mode. Now run Install again.

## Step 3: Program your channels

1. In the CPS, open the **Codeplug Editor**.
2. Click **Read** to get what is on the radio now.
3. Make your changes. The next pages show how.
4. Click **Write** to send them to the radio.

Save your codeplug to a file on your computer too (**Save**). Then you can load it again any time.

## Updating later

Download the newest CPS, open it, and choose **Update**. Your channels and settings stay on the radio.

## Going back to stock

On the CPS's **Install** page, choose **Restore** and pick the backup the installer made in Step 2. It puts the
original firmware back. If you have Baofeng's own firmware file (`DM32.01.01.049.bin`), Restore can use that too. Your
original channels are still on the radio, because RadioWorks never erases the area where the stock firmware keeps
them.

## Rules to know before you transmit

- **RadioWorks is for amateur radio.** Modified firmware is not covered by the radio's FCC certification for business
  or public safety (Part 90) use.
- **Public safety talkgroups you import are receive only.** You can listen; the radio won't transmit on them.
- **No encryption on amateur frequencies.** It is against the rules. The radio won't let you set it there.
