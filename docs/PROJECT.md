# SlideX

## Purpose

SlideX is John's Tauri desktop app. This repository, and this Project, are its documentation home. Product code lives here; this file is the place that records how the Project is run.

## Release and installer

SlideX is released as an NSIS installer. The install is per user: the bundle uses current-user install mode, which requests user execution level. Installing SlideX never needs administrator rights.

## Owners

Sia is the developer and the project manager. Cleo does QA. Pia owns delivery, GO, and merges. Hana owns architecture.

## Build rule

Builds and tests run on ZB20. They do not run on AX03 while RecorderX records.

## AX03 job queue

This Project ID is "slidex" in the AX03 central job queue registry (design: ax03-central-job-queue-20261215).
